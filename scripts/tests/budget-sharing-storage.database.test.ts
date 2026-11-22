import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id } from "./mutation-fixture.js";
import {
  seed,
  remember,
  completeSnapshotData,
  completeSnapshotCatalogs,
} from "./backup-snapshot-fixture.js";
import {
  auth,
  budgetRow,
  manifest,
  open,
  append,
  encodedRow,
  invalid,
  quote,
  stage,
  target,
  runRestoreControl,
} from "./portable-restore-fixture.js";
import {
  setup,
  publish,
  destination,
  budgetStage,
} from "./restore-publication-fixture.js";

const currentRow = { ...budgetRow, sharing_mode: "shared" };
const validate = (row: unknown, version: unknown) =>
  `eb_private.fn_portable_row_validate_version('budget','budget',${quote(JSON.stringify(row))},${version === null ? "NULL" : String(version)})`;
const mapping = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
  SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
  SELECT eb_private.fn_portable_restore_project_step(${target},0);`;

describe("persisted budget grouping and versioned recovery", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest: migrations, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(migrations, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("persists explicit grouping independently of membership and rejects unknown modes", async () => {
    expect(
      await last(`INSERT INTO public.budgets(id,name,currency) VALUES('${id(49000)}','Synthetic personal','USD');
      UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
      DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id<>'${id(1)}';
      SELECT (SELECT sharing_mode FROM public.budgets WHERE id='${id(49000)}'),
        (SELECT sharing_mode FROM public.budgets WHERE id='${budget}'),
        (SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}');`),
    ).toBe("personal|shared|1");
    await expect(
      database.sql(
        `BEGIN;UPDATE public.budgets SET sharing_mode='public' WHERE id='${budget}';ROLLBACK;`,
      ),
    ).rejects.toThrow();
    expect(
      await database.sql(
        `SELECT sharing_mode FROM public.budgets WHERE id='${budget}'`,
      ),
    ).toBe("personal");
  });

  it("validates each exact wire shape without accepting a version downgrade or unknown fields", async () => {
    expect(
      await last(`SELECT ${validate(budgetRow, 1)}=${quote(JSON.stringify(budgetRow))}::jsonb,
      ${validate(currentRow, 2)}=${quote(JSON.stringify(currentRow))}::jsonb,
      ${validate(currentRow, 3)}=${quote(JSON.stringify(currentRow))}::jsonb;`),
    ).toBe("t|t|t");
    for (const [row, version] of [
      [currentRow, 1],
      [budgetRow, 2],
      [currentRow, 0],
      [currentRow, 4],
      [currentRow, null],
      [{ ...currentRow, sharing_mode: null }, 2],
      [{ ...currentRow, sharing_mode: "public" }, 2],
      [{ ...currentRow, sharing_mode: true }, 2],
      [{ ...currentRow, extra: 1 }, 2],
      [budgetRow, 3],
      [{ ...currentRow, sharing_mode: null }, 3],
      [{ ...currentRow, sharing_mode: "public" }, 3],
      [{ ...currentRow, sharing_mode: true }, 3],
      [{ ...currentRow, extra: 1 }, 3],
    ] as const)
      expect(await last(`${invalid(validate(row, version))}SELECT true;`)).toBe(
        "t",
      );
    const duplicate = JSON.stringify(currentRow).replace(
      "{",
      '{"sharing_mode":"personal",',
    );
    expect(
      await last(
        `${invalid(`eb_private.fn_portable_row_validate_version('budget','budget',${quote(duplicate)},2)`)}SELECT true;`,
      ),
    ).toBe("t");
  });

  it("binds staged rows to the declared content version and preserves exact retry bytes", async () => {
    const bytes = encodedRow(currentRow);
    expect(
      await last(`${open()}
      ${invalid(append("budget", 0, bytes))}
      SELECT byte_count,row_count FROM eb_private.portable_restore_streams WHERE stage_id=${target} AND entity='budget';`),
    ).toBe("0|0");
    expect(
      await last(`${open({ ...manifest(), contentVersion: 2 })}
      SELECT set_config('synthetic.append',${append("budget", 0, bytes)}::text,true);
      SELECT ${append("budget", 0, bytes)}=current_setting('synthetic.append')::jsonb,
        (SELECT payload->>'sharing_mode' FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='budget');`),
    ).toBe("t|shared");
  });

  it.each([1, 2])(
    "publishes content version %i with correct grouping and only the restoring owner",
    async (version) => {
      const rows = version === 2 ? { budget: [currentRow] } : {};
      expect(
        await last(`${setup({ budgetOnly: true, budgetRows: rows, budgetContentVersion: version })}
      SELECT ${publish};
      SELECT (SELECT sharing_mode FROM public.budgets WHERE id=${destination}),
        (SELECT count(*) FROM public.budget_access WHERE budget_id=${destination}),
        (SELECT role FROM public.budget_access WHERE budget_id=${destination} AND user_id='${id(1)}'),
        (SELECT payload ? 'sharing_mode' FROM eb_private.portable_restore_rows WHERE stage_id=${budgetStage} AND entity='budget');`),
      ).toBe(
        `${version === 2 ? "shared" : "personal"}|1|owner|${version === 2 ? "t" : "f"}`,
      );
    },
  );

  it("captures new grouping once and uses that content version for both catalog and export", async () => {
    expect(
      await last(`${seed}UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';${remember}
      UPDATE public.budgets SET sharing_mode='personal' WHERE id='${budget}';
      ${completeSnapshotData}${completeSnapshotCatalogs}
      SELECT (SELECT content_version FROM eb_private.backup_snapshots),
        (SELECT payload::jsonb->>'sharing_mode' FROM eb_private.backup_snapshot_rows WHERE entity='budget'),
        (SELECT eb_private.fn_backup_export_context(generation_id)->>'contentVersion' FROM eb_private.backup_snapshots);`),
    ).toBe("3|shared|3");
  });

  it.each(["anon", "authenticated", "service_role"])(
    "does not grant %s direct access to version codecs",
    async (role) => {
      expect(
        await database.sql(`SELECT has_function_privilege('${role}','eb_private.fn_portable_row_profile_version(integer)','EXECUTE'),
      has_function_privilege('${role}','eb_private.fn_portable_row_validate_version(text,text,text,integer)','EXECUTE');`),
      ).toBe("f|f");
    },
  );
});

describe("upgrade from content version 1", () => {
  it("preserves captured bytes, pending catalogs and already projected recovery sessions", async () => {
    const database = await DisposableDatabase.create();
    try {
      await database.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest: migrations, sources } = readMigrations(process.cwd());
      const prior = {
        ...migrations,
        migrations: migrations.migrations.filter((m) => m.id < "0119"),
      };
      await database.sql(migrationTransaction(prior, "hosted", sources));
      await database.sql(fixture);
      await database.sql(
        `BEGIN;${auth()}${seed}${remember}${stage()}${mapping}COMMIT;`,
      );
      const captured = await database.sql(
        "SELECT jsonb_agg(payload ORDER BY ordinal) FROM eb_private.backup_snapshot_rows",
      );
      const source = await database.sql(
        "SELECT payload FROM eb_private.portable_restore_rows WHERE entity='budget'",
      );
      // Bootstrap deliberately refuses populated instances. Exercise only the
      // two migration bodies on this owned disposable synthetic fixture; this
      // does not stand in for the later verified-backup upgrade workflow.
      await expect(
        database.sql(migrationTransaction(migrations, "hosted", sources)),
      ).rejects.toThrow();
      await database.sql(
        "BEGIN;" +
          migrations.migrations
            .filter((m) => m.id >= "0119")
            .map((m) => readFileSync(m.file, "utf8"))
            .join("\n") +
          "COMMIT;",
      );
      expect(
        await database.sql(
          "SELECT jsonb_agg(payload ORDER BY ordinal) FROM eb_private.backup_snapshot_rows",
        ),
      ).toBe(captured);
      expect(
        await database.sql(
          "SELECT payload FROM eb_private.portable_restore_rows WHERE entity='budget'",
        ),
      ).toBe(source);
      expect(
        await database.sql(`SELECT (SELECT sharing_mode FROM public.budgets WHERE id='${budget}'),
        (SELECT projected_payload->>'sharing_mode' FROM eb_private.portable_restore_rows WHERE entity='budget'),
        (SELECT content_version FROM eb_private.backup_snapshots);`),
      ).toBe("shared|personal|1");
      const output =
        await database.sql(`BEGIN;${auth()}${completeSnapshotData}${completeSnapshotCatalogs}
        SELECT eb_private.fn_backup_export_context(generation_id)->>'contentVersion' FROM eb_private.backup_snapshots;ROLLBACK;`);
      expect(output.split("\n").at(-2)).toBe("1");
      expect(
        await database.sql(`SELECT column_default FROM information_schema.columns
        WHERE table_schema='eb_private' AND table_name='backup_snapshots' AND column_name='content_version'`),
      ).toBe("3");
    } finally {
      await database.dispose();
    }
  });
});
