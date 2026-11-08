import {
  restoreCommitRequestSchema,
  restoreCommitReceiptSchema,
} from "../../packages/core/src/restore-jobs.js";
import { synchronizedSql } from "./database-race.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { auth, runRestoreControl, target } from "./portable-restore-fixture.js";
import {
  setup,
  personalStage,
  budgetStage,
  imageRow,
} from "./restore-publication-fixture.js";

const request = "current_setting('synthetic.publish_request')::jsonb";
const commit = `public.fn_restore_commit(${request})`;
const job = "(current_setting('synthetic.admitted')::jsonb->>'jobId')::uuid";
const admit = `SET LOCAL ROLE authenticated;SELECT set_config('synthetic.admitted',${commit}::text,true);RESET ROLE;`;
const tick = "eb_private.fn_restore_job_tick()";
const clearClaims = "SELECT set_config('request.jwt.claims','{}',true);";
const result = `public.fn_restore_result(jsonb_build_object('jobId',${job}))`;
const status = `(SELECT state FROM public.jobs WHERE id=${job})`;
const clean = `(SELECT count(*) FROM eb_private.portable_restore_execution)`;
const safeLogging = `SET log_statement='none';SET log_min_duration_statement=-1;
  SET log_min_duration_sample=-1;SET log_transaction_sample_rate=0;
  SET log_parameter_max_length_on_error=0;SET pgaudit.log='none';
  SET pgaudit.log_parameter='off';SET auto_explain.log_min_duration=-1;`;
const configure = `SELECT eb_private.fn_hosted_dispatch_configure('abcdefghijklmnopqrst','sb_publishable_${"p".repeat(32)}','sb_secret_${"s".repeat(32)}');
  SELECT eb_private.fn_hosted_dispatch_schedule(true);`;
const prepare = () => `${safeLogging}${configure}${setup()}`;
const cancel = (requestId = id(49001)) =>
  `public.fn_job_cancel(jsonb_build_object('jobId',${job},'requestId','${requestId}','expectedVersion',(SELECT version FROM public.jobs WHERE id=${job})))`;

describe("durable restore admission and independent SQL execution", () => {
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
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("admits one personal job without changing financial rows and replays the exact receipt", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${commit}=current_setting('synthetic.admitted')::jsonb,
      ${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),
      (SELECT actor_id='${id(1)}' AND session_id='${id(101)}' AND cardinality(selected_stage_ids)=2 FROM eb_private.portable_restore_job_requests),${clean};`),
    ).toBe("t|queued|1|0|t|0");
  });
  it("claims without browser claims then atomically publishes and settles on a later tick", async () => {
    expect(
      await last(`${prepare()}${admit}${clearClaims}SELECT ${tick};SELECT set_config('synthetic.claimed',${status},true);
      SELECT ${tick};${auth()}SELECT current_setting('synthetic.claimed'),${status},(SELECT count(*) FROM public.budgets),
      ${result}->'publication'->>'state',${result}->'job'->>'progressDone',(SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT string_agg(outcome,',') FROM public.job_attempts),${clean},${tick}->>'state';`),
    ).toBe("running|succeeded|2|published|1|es|succeeded|0|idle");
  });
  it("keeps HTTP pending and backoff from blocking admitted SQL work", async () => {
    expect(
      await last(`${prepare()}${admit}${clearClaims}
      UPDATE eb_private.hosted_dispatch SET pending_request_id=987,pending_since=clock_timestamp(),next_run_at=clock_timestamp()+interval '5 minutes';
      SELECT eb_private.fn_hosted_dispatch_tick();SELECT set_config('synthetic.claimed',${status},true);
      SELECT eb_private.fn_hosted_dispatch_tick();SELECT current_setting('synthetic.claimed'),${status},
      (SELECT count(*) FROM net.http_request_queue),(SELECT pending_request_id FROM eb_private.hosted_dispatch),${clean};`),
    ).toBe("running|succeeded|0|987|0");
  });
  it("refuses admission until the actual configured schedule is enabled and owned", async () => {
    expect(
      await last(`${setup()}${refuse(`PERFORM ${commit}`, "55000", "EB_JOB_KIND_UNAVAILABLE")}
      ${safeLogging}${configure}UPDATE cron.job SET active=false;
      ${refuse(`PERFORM ${commit}`, "55000", "EB_JOB_KIND_UNAVAILABLE")}
      SELECT count(*) FROM public.jobs;`),
    ).toBe("0");
  });
  it("refuses unverified images and changed reviewed preferences before admission", async () => {
    expect(
      await last(`${safeLogging}${configure}${setup({ rows: { "file-object": [imageRow] } })}
      ${refuse(`PERFORM ${commit}`, "22023", "EB_RECOVERY_INVALID")}SELECT count(*) FROM public.jobs;`),
    ).toBe("0");
    expect(
      await last(`${prepare()}UPDATE public.user_settings SET version=version+1 WHERE user_id='${id(1)}';
      ${refuse(`PERFORM ${commit}`, "P0001", "EB_VERSION_CONFLICT")}SELECT count(*) FROM public.jobs;`),
    ).toBe("0");
  });
  it("rejects overlapping selections and mismatched request reuse", async () => {
    expect(
      await last(`${prepare()}${admit}
      ${refuse(`PERFORM public.fn_restore_commit(jsonb_set(${request},'{requestId}',${json(id(49002))}))`, "40001", "EB_CONFLICT")}
      ${refuse(`PERFORM public.fn_restore_commit(jsonb_set(${request},'{preferences,settings}','"keep-current"'))`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT count(*) FROM public.jobs;`),
    ).toBe("1");
  });
  it.each([false, true])(
    "cancellation before execution wins after claim=%s",
    async (claimed) => {
      expect(
        await last(`${prepare()}${admit}${claimed ? `SELECT ${tick};` : ""}SELECT ${cancel()};${clearClaims}
      SELECT ${tick}->>'state',${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
      ).toBe("idle|cancelled|1|0|0");
    },
  );
  it("protects active selections from discard then permits cleanup after explicit cancellation", async () => {
    const discard = `public.fn_restore_stage(jsonb_build_object('operation','discard','stageId',${personalStage}))`;
    expect(
      await last(`${prepare()}${admit}${refuse(`PERFORM ${discard}`, "40001", "EB_CONFLICT")}
      SELECT ${cancel()};SELECT ${discard}->>'state',${status},(SELECT count(*) FROM public.budgets);`),
    ).toBe("absent|cancelled|1");
  });
  it.each([
    ["session revoked", `DELETE FROM auth.sessions WHERE id='${id(101)}'`],
    [
      "session expired",
      `UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${id(101)}'`,
    ],
    [
      "membership removed",
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
    ],
    [
      "identity disabled",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}'`,
    ],
    [
      "instance changed",
      `UPDATE eb_private.identity_state SET instance_id='${id(49003)}'`,
    ],
  ])("refuses the captured authority after %s", async (_label, change) => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};${change};${clearClaims}SELECT ${tick};
      SELECT ${status},(SELECT error_code FROM public.jobs WHERE id=${job}),(SELECT count(*) FROM public.budgets),
      (SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
    ).toBe("failed|denied|1|0|0");
  });
  it("refuses preferences changed between review and execution", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};UPDATE public.user_settings SET interface_language='en',version=version+1 WHERE user_id='${id(1)}';
      ${clearClaims}SELECT ${tick};${auth()}SELECT ${status},${result}->'job'->'error'->>'code',
      (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
    ).toBe("failed|version_conflict|1|0|0");
  });
  it.each([false, true])(
    "expires admission without publication after claim=%s",
    async (claimed) => {
      expect(
        await last(`${prepare()}${admit}${claimed ? `SELECT ${tick};` : ""}
      UPDATE eb_private.portable_restore_job_requests SET expires_at=clock_timestamp()-interval '1 second';${clearClaims}SELECT ${tick};
      SELECT ${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
      ).toBe("failed|1|0|0");
    },
  );
  it("rejects a selected archive that expires while a job is waiting", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${budgetStage};
      ${clearClaims}SELECT ${tick};${auth()}SELECT ${status},${result}->'job'->'error'->>'code',(SELECT count(*) FROM public.budgets),${clean};`),
    ).toBe("failed|invalid_input|1|0");
  });
  it("rolls back rows, receipts, revisions and preference writes on a late publication failure", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};
      CREATE FUNCTION pg_temp.refuse_restore_publication() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN RAISE EXCEPTION 'Synthetic publication refusal' USING ERRCODE='23514';END $late$;
      CREATE TRIGGER synthetic_restore_refusal AFTER INSERT ON eb_private.portable_restore_publications FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse_restore_publication();
      ${clearClaims}SELECT ${tick};SELECT ${status},(SELECT count(*) FROM public.budgets),(SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT bool_and(state='rows-ready') FROM eb_private.portable_restore_sessions),${clean};`),
    ).toBe("failed|1|en|0|t|0");
  });
  it("rolls back publication and success when settlement revokes the admitted session", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};
      CREATE FUNCTION pg_temp.revoke_restore_settlement() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN DELETE FROM auth.sessions WHERE id='${id(101)}';RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_restore_revoke AFTER UPDATE OF state ON public.jobs FOR EACH ROW WHEN(NEW.kind='backup.restore' AND NEW.state='succeeded') EXECUTE FUNCTION pg_temp.revoke_restore_settlement();
      ${clearClaims}SELECT ${tick};SELECT ${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),
      (SELECT count(*) FROM auth.sessions WHERE id='${id(101)}'),(SELECT outcome FROM public.job_attempts),${clean};`),
    ).toBe("failed|1|0|1|permanent-error|0");
  });
  it("keeps success and its durable receipt through cancellation, stage purge and admission replay", async () => {
    expect(
      await last(`${prepare()}${admit}${clearClaims}SELECT ${tick};SELECT ${tick};${auth()}
      SELECT ${cancel()};SELECT eb_private.fn_portable_restore_purge(${personalStage});SELECT eb_private.fn_portable_restore_purge(${budgetStage});
      SET LOCAL ROLE authenticated;SELECT ${commit}=current_setting('synthetic.admitted')::jsonb,${result}->'job'->>'state',${result}->'publication'->>'state';`),
    ).toBe("t|succeeded|published");
  });
  it("does not expose another user's receipt or allow caller supplied identity", async () => {
    expect(
      await last(`${prepare()}${admit}${auth(2)}
      ${refuse(`PERFORM ${result}`, "42501", "EB_DENIED")}${refuse(`PERFORM ${commit}`, "42501", "EB_DENIED")}${auth()}
      ${refuse(`PERFORM public.fn_restore_commit(${request}||jsonb_build_object('actorId','${id(2)}'))`, "22023", "EB_RECOVERY_INVALID")}
      SELECT count(*) FROM public.jobs;`),
    ).toBe("1");
  });
  it("cannot substitute GUCs or a temporary table for private execution authority", async () => {
    expect(
      await last(`${prepare()}${admit}${clearClaims}CREATE TEMP TABLE portable_restore_execution(transaction_id text,job_id uuid,claim_token uuid,claim_fence bigint);
      INSERT INTO portable_restore_execution VALUES(pg_current_xact_id()::text,${job},'${id(49004)}',1);
      SELECT set_config('request.restore_job',${job}::text,true);SELECT set_config('request.actor_id','${id(1)}',true);
      ${refuse(`PERFORM eb_private.fn_portable_restore_actor(${target})`, "42501", "EB_UNAUTHENTICATED")}
      SELECT ${status},${clean};`),
    ).toBe("queued|0");
  });
  it("keeps private authority and execution closed and generic service claims away from restore work", async () => {
    expect(
      await last(
        `${prepare()}${admit}SET LOCAL ROLE service_role;SELECT public.fn_job_claim('{}')->>'state';`,
      ),
    ).toBe("idle");
    expect(
      await database.sql(`SELECT bool_and(NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
      AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')) FROM pg_proc p
      WHERE p.oid IN ('eb_private.fn_restore_job_actor(uuid)'::regprocedure,'eb_private.fn_portable_restore_actor(uuid)'::regprocedure,'eb_private.fn_restore_job_tick()'::regprocedure);`),
    ).toBe("t");
    expect(
      await database.sql(`SELECT bool_and(p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
      AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')) FROM pg_proc p
      WHERE p.oid IN ('public.fn_restore_commit(jsonb)'::regprocedure,'public.fn_restore_result(jsonb)'::regprocedure);`),
    ).toBe("t");
  });

  it("rolls back admission if extending the selected group crosses an original deadline", async () => {
    expect(
      await last(`${prepare()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=${budgetStage};
      SELECT set_config('synthetic.old_deadline',(SELECT expires_at::text FROM eb_private.portable_restore_sessions WHERE id=${budgetStage}),true);
      CREATE FUNCTION pg_temp.delay_restore_admission() RETURNS trigger LANGUAGE plpgsql AS $pause$ BEGIN
        PERFORM pg_sleep(greatest(0,extract(epoch FROM current_setting('synthetic.old_deadline')::timestamptz-clock_timestamp()))::double precision+0.02);RETURN NEW;END $pause$;
      CREATE TRIGGER synthetic_restore_admission_delay BEFORE UPDATE ON eb_private.portable_restore_sessions FOR EACH ROW WHEN(NEW.expires_at>OLD.expires_at) EXECUTE FUNCTION pg_temp.delay_restore_admission();
      ${refuse(`PERFORM ${commit}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM public.jobs),(SELECT count(*) FROM eb_private.portable_restore_job_requests),
        (SELECT expires_at::text=current_setting('synthetic.old_deadline') FROM eb_private.portable_restore_sessions WHERE id=${budgetStage}),${clean};`),
    ).toBe("0|0|t|0");
  });
  it.each(["session", "claim"])(
    "rolls back success if the %s deadline passes during final settlement",
    async (boundary) => {
      const deadlineSql =
        boundary === "session"
          ? `UPDATE auth.sessions SET not_after=clock_timestamp()+interval '500 milliseconds' WHERE id='${id(101)}';SELECT set_config('synthetic.final_deadline',(SELECT not_after::text FROM auth.sessions WHERE id='${id(101)}'),true);`
          : `UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=${job};SELECT set_config('synthetic.final_deadline',(SELECT lease_expires_at::text FROM public.jobs WHERE id=${job}),true);`;
      expect(
        await last(`${prepare()}${admit}SELECT ${tick};${deadlineSql}
      CREATE FUNCTION pg_temp.delay_restore_settlement() RETURNS trigger LANGUAGE plpgsql AS $pause$ BEGIN
        PERFORM pg_sleep(greatest(0,extract(epoch FROM current_setting('synthetic.final_deadline')::timestamptz-clock_timestamp()))::double precision+0.02);RETURN NEW;END $pause$;
      CREATE TRIGGER synthetic_restore_settlement_delay AFTER UPDATE OF state ON public.jobs FOR EACH ROW WHEN(NEW.kind='backup.restore' AND NEW.state='succeeded') EXECUTE FUNCTION pg_temp.delay_restore_settlement();
      ${clearClaims}SELECT ${tick};SELECT ${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),
        (SELECT outcome FROM public.job_attempts),(SELECT bool_and(state='rows-ready') FROM eb_private.portable_restore_sessions),${clean};`),
      ).toBe("failed|1|0|permanent-error|t|0");
    },
  );
  it("rejects a mismatched private claim fence without publishing", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};
      CREATE FUNCTION pg_temp.change_restore_context() RETURNS trigger LANGUAGE plpgsql AS $fence$ BEGIN NEW.claim_token:='${id(49005)}';RETURN NEW;END $fence$;
      CREATE TRIGGER synthetic_restore_context_fence BEFORE INSERT ON eb_private.portable_restore_execution FOR EACH ROW EXECUTE FUNCTION pg_temp.change_restore_context();
      ${clearClaims}SELECT ${tick};SELECT ${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
    ).toBe("failed|1|0|0");
  });
  it("retains only the durable claim when the publication transaction is rolled back", async () => {
    expect(
      await last(`${prepare()}${admit}SELECT ${tick};SAVEPOINT synthetic_before_restore;
      ${clearClaims}SELECT ${tick};ROLLBACK TO SAVEPOINT synthetic_before_restore;
      SELECT set_config('synthetic.rolled_back',jsonb_build_array(${status},(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),${clean})::text,true);
      ${clearClaims}SELECT ${tick};SELECT current_setting('synthetic.rolled_back'),${status},(SELECT count(*) FROM public.budgets),
        (SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT attempts FROM public.jobs WHERE id=${job}),${clean};`),
    ).toBe('["running", 1, 0, 0]|succeeded|2|1|1|0');
  });
  it("keeps an externally disabled schedule from advancing admitted work", async () => {
    expect(
      await last(`${prepare()}${admit}UPDATE cron.job SET active=false;${clearClaims}
      SELECT eb_private.fn_hosted_dispatch_tick(),${status},(SELECT count(*) FROM public.budgets),${clean};`),
    ).toBe("disabled|queued|1|0");
  });

  it("survives the submitting connection closing and runs from independent scheduler transactions", async () => {
    const submitted = await database.sql(`BEGIN;${auth()}${prepare()}
      SELECT ${request};COMMIT;`);
    const saved = restoreCommitRequestSchema.parse(
      JSON.parse(submitted.split("\n").at(-2) ?? "null"),
    );
    const outcomes = await synchronizedSql(
      database,
      "READ COMMITTED",
      [0, 1].map(() => ({
        prepare: "",
        run: `${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_restore_commit(${json(saved)})`,
      })),
    );
    const receipts = outcomes.map((value) =>
      restoreCommitReceiptSchema.parse(JSON.parse(value)),
    );
    expect(receipts[0]).toEqual(receipts[1]);
    expect(
      await database.sql(
        "SELECT count(*) FROM public.jobs WHERE kind='backup.restore'",
      ),
    ).toBe("1");
    expect(
      await database.sql(
        "SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'absent')",
      ),
    ).toBe("absent");
    await database.sql("SELECT eb_private.fn_hosted_dispatch_tick()");
    expect(
      await database.sql(
        "SELECT state FROM public.jobs WHERE kind='backup.restore'",
      ),
    ).toBe("running");
    await database.sql("SELECT eb_private.fn_hosted_dispatch_tick()");
    expect(
      await database.sql(`SELECT (SELECT state FROM public.jobs WHERE kind='backup.restore'),(SELECT count(*) FROM public.budgets),
      (SELECT count(*) FROM eb_private.portable_restore_publications),${clean};`),
    ).toBe("succeeded|2|1|0");
  });
});
