import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { auth, runRestoreControl } from "./portable-restore-fixture.js";
import { setup, personalStage } from "./restore-publication-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { restoreCommitRequestSchema } from "../../packages/core/src/restore-jobs.js";
import { requireRestoreAdmission } from "../../packages/core/src/restore-intent.js";

const request = "current_setting('synthetic.publish_request')::jsonb",
  resolve = `public.fn_restore_admission(${request})`,
  commit = `public.fn_restore_commit(${request})`,
  discard = `public.fn_restore_stage(jsonb_build_object('operation','discard','stageId',${personalStage}))`;
describe("serialized current-user restore admission resolution", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      readFileSync("scripts/tests/hosted-dispatch-fixture.sql", "utf8") +
        readFileSync("supabase/hosted-dispatch-setup.sql", "utf8"),
    );
    await database.sql(fixture);
    await database.sql(`SET log_statement='none';SET log_min_duration_statement=-1;SET log_min_duration_sample=-1;
      SET log_transaction_sample_rate=0;SET log_parameter_max_length_on_error=0;SET pgaudit.log='none';
      SET pgaudit.log_parameter='off';SET auto_explain.log_min_duration=-1;
      SELECT eb_private.fn_hosted_dispatch_configure('abcdefghijklmnopqrst','sb_publishable_${"p".repeat(32)}','sb_secret_${"s".repeat(32)}');
      SELECT eb_private.fn_hosted_dispatch_schedule(true);`);
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("distinguishes prepared staging from irrevocable absence without publishing or forgetting a receipt", async () => {
    expect(
      await last(`${setup()}SELECT set_config('synthetic.prepared',${resolve}->>'state',true);
      SELECT ${discard};${refuse(`PERFORM ${commit}`, "42501", "EB_DENIED")}
      SELECT current_setting('synthetic.prepared'),${resolve}->>'state',
      (SELECT count(*) FROM public.jobs),(SELECT count(*) FROM public.budgets);
    `),
    ).toBe("prepared|absent|0|1");
    expect(
      await last(`${setup()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${personalStage};
      SELECT ${resolve}->>'state';`),
    ).toBe("absent");
  });
  it("refuses a stale transaction snapshot before reporting absence", async () => {
    const absent = {
      requestId: id(72001),
      stageId: id(72002),
      preferences: {
        settings: "keep-current",
        notifications: "keep-current",
        expectedSha256: "a".repeat(64),
      },
    };
    const output =
      await database.sql(`BEGIN ISOLATION LEVEL REPEATABLE READ;${auth()}
      ${refuse(`PERFORM public.fn_restore_admission(${json(absent)})`, "40001", "EB_CONFLICT")}
      SELECT 'refused';ROLLBACK;`);
    expect(output.split("\n").at(-2)).toBe("refused");
  });
  it("returns the original admission after terminal cancellation and staging removal", async () => {
    const job =
      "(current_setting('synthetic.admitted')::jsonb->>'jobId')::uuid";
    expect(
      await last(`${setup()}SELECT set_config('synthetic.admitted',${commit}::text,true);
      SELECT public.fn_job_cancel(jsonb_build_object('jobId',${job},'requestId','${id(72000)}','expectedVersion',(SELECT version FROM public.jobs WHERE id=${job})));
      SELECT ${discard};SELECT ${resolve}->>'state',${resolve}->'receipt'=current_setting('synthetic.admitted')::jsonb;
    `),
    ).toBe("submitted|t");
  });
  it("refuses changed request reuse, stale authority and malformed preferences", async () => {
    expect(
      await last(`${setup()}SELECT ${commit};
      ${refuse(`PERFORM public.fn_restore_admission(jsonb_set(${request},'{preferences,settings}','"keep-current"'))`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      DELETE FROM auth.sessions WHERE id='${id(101)}';
      ${refuse(`PERFORM ${resolve}`, "42501", "EB_UNAUTHENTICATED")}
      SELECT count(*) FROM public.jobs;`),
    ).toBe("1");
    expect(
      await last(`${setup()}
      ${refuse(`PERFORM public.fn_restore_admission(jsonb_set(${request},'{preferences,settings}','null'))`, "22023", "EB_RECOVERY_INVALID")}
      ${refuse(`PERFORM public.fn_restore_admission(${request}||jsonb_build_object('actorId','${id(2)}'))`, "22023", "EB_RECOVERY_INVALID")}
      SELECT ${resolve}->>'state';`),
    ).toBe("prepared");
  });
  it("does not expose another actor's staging or receipt and excludes service and anonymous callers", async () => {
    expect(
      await last(
        `${setup()}SELECT ${commit};${auth(2)}SELECT ${resolve}->>'state';`,
      ),
    ).toBe("absent");
    expect(
      await database.sql(`SELECT has_function_privilege('authenticated','public.fn_restore_admission(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_restore_admission(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_restore_admission(jsonb)','EXECUTE'),
      (SELECT prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='public.fn_restore_admission(jsonb)'::regprocedure);`),
    ).toBe("t|f|f|t");
  });
  it("serializes resolution with a racing commit and never reports absence for an admitted request", async () => {
    const output = await database.sql(
      `BEGIN;${auth()}${setup()}SELECT ${request};COMMIT;`,
    );
    const saved = restoreCommitRequestSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? "null"),
    );
    const outcomes = await synchronizedSql(database, "READ COMMITTED", [
      {
        prepare: "",
        run: `${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_restore_commit(${json(saved)})`,
      },
      {
        prepare: "",
        run: `${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_restore_admission(${json(saved)})`,
      },
    ]);
    expect(["prepared", "submitted"]).toContain(
      requireRestoreAdmission(saved, JSON.parse(outcomes[1]!)).state,
    );
    const resolved = await database.sql(
      `BEGIN;${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_restore_admission(${json(saved)});COMMIT;`,
    );
    expect(
      requireRestoreAdmission(
        saved,
        JSON.parse(resolved.split("\n").at(-2) ?? "null"),
      ),
    ).toMatchObject({ state: "submitted", receipt: JSON.parse(outcomes[0]!) });
    expect(
      await database.sql(
        "SELECT count(*) FROM public.jobs WHERE kind='backup.restore'",
      ),
    ).toBe("1");
  });
});
