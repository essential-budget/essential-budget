import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";
const rows = {
  account: Array.from({ length: 145 }, (_, n) => ({
    ...account,
    id: id(12000 + n),
    name: "Synthetic projected " + n,
    balance: "100",
    last_modified_by: null,
  })),
};
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const step = (offset: number | string, owned = target) =>
  `eb_private.fn_portable_restore_project_budget_step(${owned},${offset})`;
const conflict = (expression: string) =>
  refuse(`PERFORM ${expression}`, "40001", "EB_CONFLICT");
const state = `SELECT (SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL),projection_offset,projection_receipt IS NULL FROM eb_private.portable_restore_sessions WHERE id=${target};`;
describe("bounded durable budget projection", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  const create = async () => {
    const result = await database.sql(
      `BEGIN;${auth()}${stage(rows)}${prepare}SELECT ${target};COMMIT;`,
    );
    return result.split("\n").at(-2)!;
  };
  const cleanup = async (owned: string) =>
    database.sql(
      `BEGIN;${auth()}DO $cleanup$ DECLARE r jsonb;BEGIN FOR n IN 1..10 LOOP r:=eb_private.fn_portable_restore_purge('${owned}',false);IF r->>'state'='absent' THEN RETURN;END IF;END LOOP;RAISE EXCEPTION 'Synthetic projection cleanup incomplete';END $cleanup$;COMMIT;`,
    );
  it("writes at most 64 rows and returns exact lost-acknowledgment retries without advancing", async () => {
    expect(
      await last(`${stage(rows)}${invalid(step(0))}${prepare}SELECT set_config('synthetic.reply',${step(0)}::text,true);
   SELECT ${step(0)}=current_setting('synthetic.reply')::jsonb,
    (current_setting('synthetic.reply')::jsonb->>'processed')::integer=64,
    (current_setting('synthetic.reply')::jsonb->>'nextOffset')::integer=64,
    (current_setting('synthetic.reply')::jsonb->>'rows')::integer=147,
    current_setting('synthetic.reply')::jsonb->>'state'='projecting',
    (SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL),
    (SELECT count(*) FROM public.accounts);`),
    ).toBe("t|t|t|t|t|64|0");
  });
  it("finishes bounded batches and preserves the final write receipt after completion reads", async () => {
    expect(
      await last(`${stage(rows)}${prepare}SELECT ${step(0)};SELECT ${step(64)};SELECT set_config('synthetic.final',${step(128)}::text,true);
   SELECT ${step(147)}->>'processed'='0',${step(128)}=current_setting('synthetic.final')::jsonb,
    current_setting('synthetic.final')::jsonb->>'processed'='19',current_setting('synthetic.final')::jsonb->>'state'='projected',
    (SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL),
    (SELECT bool_and(projected_payload=eb_private.fn_portable_restore_project_budget_row(${target},entity,source_key)
      AND projected_key=eb_private.fn_portable_restore_key(${target},entity,source_key)) FROM eb_private.portable_restore_rows),
    (SELECT bool_and(payload->>'balance'='100' AND payload->'last_modified_by'='null'::jsonb) FROM eb_private.portable_restore_rows WHERE entity='account');`),
    ).toBe("t|t|t|t|147|t|t");
  });
  it("rejects invalid, stale and future cursors without overwriting stored projection", async () => {
    expect(
      await last(`${stage(rows)}${prepare}${invalid(step(-1))}${invalid(step("NULL"))}${invalid(step("9007199254740992"))}
   ${conflict(step(1))}${conflict(step("9007199254740991"))}SELECT ${step(0)};SELECT ${step(64)};
   ${conflict(step(0))}${conflict(step(65))}${state}`),
    ).toBe("128|128|f");
  });
  it("rolls back every row and its receipt when a later row fails", async () => {
    expect(
      await last(`${stage(rows)}${prepare}
   CREATE FUNCTION pg_temp.fail_projection() RETURNS trigger LANGUAGE plpgsql AS $failure$ BEGIN
    IF (SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL)=2 THEN RAISE EXCEPTION 'Synthetic projection failure';END IF;RETURN NEW;END $failure$;
   CREATE TRIGGER synthetic_projection_failure AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_projection();
   ${refuse(`PERFORM ${step(0)}`, "P0001", "Synthetic projection failure")}${state}`),
    ).toBe("0|0|t");
  });
  it("rolls back provisional writes and lease changes after late expiry", async () => {
    expect(
      await last(`${stage(rows)}${prepare}
   CREATE FUNCTION pg_temp.expire_projection() RETURNS trigger LANGUAGE plpgsql AS $expire$ BEGIN
    UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $expire$;
   CREATE TRIGGER synthetic_projection_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_projection();
   ${refuse(`PERFORM ${step(0)}`, "55000", "EB_RECOVERY_FAILED")}${state}`),
    ).toBe("0|0|t");
  });
  it("rejects foreign actors and personal projection without producing a receipt", async () => {
    expect(
      await last(
        `${stage(rows)}${prepare}${auth(2)}${refuse(`PERFORM ${step(0)}`, "42501", "EB_DENIED")}${auth()}${state}`,
      ),
    ).toBe("0|0|t");
    expect(
      await last(
        `${stage({ "user-settings": [settings] }, true)}${prepare}${invalid(step(0))}${state}`,
      ),
    ).toBe("0|0|t");
  });
  it("refuses inconsistent durable counts and corrupt replay receipts", async () => {
    expect(
      await last(`${stage(rows)}${prepare}SELECT ${step(0)};
   UPDATE eb_private.portable_restore_sessions SET projection_receipt=projection_receipt||'{"extra":true}' WHERE id=${target};
   ${conflict(step(0))}UPDATE eb_private.portable_restore_sessions SET projection_offset=63 WHERE id=${target};
   ${invalid(step(63))}SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL;`),
    ).toBe("64");
  });
  it("prevents incomplete projected pairs and changed allocated identities at the table boundary", async () => {
    expect(
      await last(`${stage(rows)}${prepare}
   ${refuse(`UPDATE eb_private.portable_restore_rows SET projected_payload='{}' WHERE stage_id=${target} AND entity='account'`, "23514", 'new row for relation "portable_restore_rows" violates check constraint "ck_portable_restore_projected_pair"')}
   ${refuse(`UPDATE eb_private.portable_restore_rows SET projected_payload=payload,projected_key=source_key WHERE stage_id=${target} AND entity='account'`, "23514", 'new row for relation "portable_restore_rows" violates check constraint "ck_portable_restore_projected_pair"')}${state}`),
    ).toBe("0|0|t");
  });
  it("keeps cancellation cleanup bounded and removes all projected output", async () => {
    expect(
      await last(`${stage(rows)}${prepare}SELECT ${step(0)};
   DO $purge$ DECLARE r jsonb;BEGIN FOR n IN 1..10 LOOP r:=eb_private.fn_portable_restore_purge(${target},false);
    IF (r->>'removed')::integer>256 THEN RAISE EXCEPTION 'Synthetic projection purge exceeded bound';END IF;
    IF r->>'state'='absent' THEN RETURN;END IF;END LOOP;RAISE EXCEPTION 'Synthetic projection purge incomplete';END $purge$;
   SELECT (SELECT count(*) FROM eb_private.portable_restore_rows),(SELECT count(*) FROM eb_private.portable_restore_sessions),(SELECT count(*) FROM public.accounts);`),
    ).toBe("0|0|0");
  });
  it("resumes from committed rows across independent database sessions", async () => {
    const owned = await create();
    try {
      const run = async (offset: number) => {
        const result = await database.sql(
          `BEGIN;${auth()}SELECT ${step(offset, `'${owned}'`)}->>'nextOffset';COMMIT;`,
        );
        return result.split("\n").at(-2);
      };
      expect(await run(0)).toBe("64");
      expect(await run(0)).toBe("64");
      expect(await run(64)).toBe("128");
      expect(await run(128)).toBe("147");
      expect(
        await database.sql(
          `SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id='${owned}' AND projected_payload IS NOT NULL`,
        ),
      ).toBe("147");
    } finally {
      await cleanup(owned);
    }
  });
  it("serializes concurrent retries to the same committed receipt", async () => {
    const owned = await create();
    try {
      const results = await synchronizedSql(
        database,
        "READ COMMITTED",
        [1, 2].map(() => ({
          prepare: "",
          run: `${auth()}SELECT ${step(0, `'${owned}'`)};`,
        })),
      );
      expect(results).toHaveLength(2);
      expect(results[0]).toBe(results[1]);
      expect(
        await database.sql(
          `SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id='${owned}' AND projected_payload IS NOT NULL`,
        ),
      ).toBe("64");
    } finally {
      await cleanup(owned);
    }
  });
  it("projects only the requested budget and reauthorizes all selected budgets on replay", async () => {
    expect(
      await last(`${stage({ account: [{ ...account, last_modified_by: null, balance: "100" }] })}SELECT set_config('synthetic.first',${target}::text,true);
      ${stage({ account: rows.account.map((row) => ({ ...row, budget_id: id(21) })) }, false, id(13000), id(21))}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.first')::uuid]);SELECT eb_private.fn_portable_restore_actor_map(${target});
      SELECT ${step(0)};
      DO $scope$ BEGIN IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=current_setting('synthetic.first')::uuid AND projected_payload IS NOT NULL) THEN RAISE EXCEPTION 'Synthetic foreign stage changed';END IF;END $scope$;
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=current_setting('synthetic.first')::uuid;
      ${refuse(`PERFORM ${step(0)}`, "55000", "EB_RECOVERY_FAILED")}SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL;`),
    ).toBe("64");
  });
  it("keeps durable projection private with hardened invoker execution", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_portable_restore_project_budget_step(uuid,bigint)','EXECUTE')`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='eb_private.fn_portable_restore_project_budget_step(uuid,bigint)'::regprocedure`,
      ),
    ).toBe("t|t");
  });
});
