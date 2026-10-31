import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const reference = "abcdefghijklmnopqrst";
const publishable = "sb_publishable_" + "p".repeat(32);
const credential = "sb_secret_" + "s".repeat(32);
const configure = `SELECT eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}');`;
const activate = "SELECT eb_private.fn_hosted_dispatch_schedule(true);";
const tick = "eb_private.fn_hosted_dispatch_tick()";
const safeLogging = `SET log_statement='none'; SET log_min_duration_statement=-1;
  SET log_min_duration_sample=-1; SET log_transaction_sample_rate=0;
  SET log_parameter_max_length_on_error=0; SET pgaudit.log='none';
  SET pgaudit.log_parameter='off'; SET auto_explain.log_min_duration=-1;`;
const reject = (expression: string, code: string, state = "55000") =>
  `DO $assert$ BEGIN BEGIN PERFORM ${expression}; EXCEPTION WHEN SQLSTATE '${state}' THEN
  IF SQLERRM='${code}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact scheduler refusal'; END $assert$;`;
const pending = "(SELECT pending_request_id FROM eb_private.hosted_dispatch)";
const respond = (status: string, timeout = "false", error = "NULL") =>
  `INSERT INTO net._http_response VALUES(${pending},${status},${timeout},${error});`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-1) ?? "");

describe("owner-only hosted dispatch scheduling and transport bookkeeping", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = (body: string, setup = configure) =>
    sql(`BEGIN; ${safeLogging} ${setup} ${body} ROLLBACK;`).then(parse);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(
      readFileSync("scripts/tests/hosted-dispatch-fixture.sql", "utf8"),
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("starts without configuration and refuses activation before setup", async () => {
    expect(
      await run(
        `${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_NOT_CONFIGURED")}
      SELECT to_jsonb(${tick});`,
        "",
      ),
    ).toBe("disabled");
  });

  it("stores a credential through the placeholder/update contract and remains disabled", async () => {
    expect(
      await run(`SELECT jsonb_build_array(${tick},
      (SELECT enabled=false AND cron_job_id IS NULL FROM eb_private.hosted_dispatch),
      (SELECT secret='synthetic-opaque-placeholder' FROM vault.secrets),
      (SELECT decrypted_secret='${credential}' FROM vault.decrypted_secrets),
      (SELECT count(*) FROM cron.job),(SELECT count(*) FROM net.http_request_queue));`),
    ).toEqual(["disabled", true, true, true, 0, 0]);
  });

  it.each([
    ["NULL", `'${publishable}'`, `'${credential}'`],
    [
      "'https://abcdefghijklmnopqrst.supabase.co'",
      `'${publishable}'`,
      `'${credential}'`,
    ],
    [`'${reference}'`, "NULL", `'${credential}'`],
    [`'${reference}'`, "'sb_publishable_short'", `'${credential}'`],
    [`'${reference}'`, `'${publishable}'`, "NULL"],
    [`'${reference}'`, `'${publishable}'`, "'sb_secret_short'"],
    [`'${reference}'`, `'${publishable}'`, "'sb_secret_'||repeat('a',510)"],
    [
      `'${reference}'`,
      `'${publishable}'`,
      "'sb_secret_'||repeat('s',32)||chr(10)||'Injected: value'",
    ],
  ])(
    "refuses untrusted configuration boundary case %#",
    async (ref, pub, key) => {
      expect(
        await run(
          `${reject(`eb_private.fn_hosted_dispatch_configure(${ref},${pub},${key})`, "EB_INVALID_INPUT", "22023")}
      SELECT to_jsonb((SELECT count(*) FROM eb_private.hosted_dispatch));`,
          "",
        ),
      ).toBe(0);
    },
  );

  it("creates one fixed credential-free cron command and supports idempotent activation/deactivation", async () => {
    expect(
      await run(`${activate} ${activate}
      SELECT eb_private.fn_hosted_dispatch_schedule(false);
      SELECT jsonb_build_array(${tick},(SELECT jsonb_build_array(count(*),bool_and(
        jobname='eb-job-dispatch' AND schedule='10 seconds' AND NOT active
        AND command='SELECT eb_private.fn_hosted_dispatch_tick();'
        AND database=current_database() AND username=current_user)) FROM cron.job));`),
    ).toEqual(["disabled", [1, true]]);
  });

  it("refuses to overwrite an existing unowned named schedule", async () => {
    expect(
      await run(`SELECT cron.schedule('eb-job-dispatch','1 hour','SELECT 1');
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_JOB_CONFLICT")}
      SELECT jsonb_build_array((SELECT cron_job_id IS NULL AND NOT enabled FROM eb_private.hosted_dispatch),
        (SELECT command='SELECT 1' AND schedule='1 hour' FROM cron.job));`),
    ).toEqual([true, true]);
  });

  it.each([
    "DROP FUNCTION net.http_post(text,jsonb,jsonb,jsonb,integer)",
    "GRANT SELECT(headers) ON net.http_request_queue TO authenticated",
  ])(
    "deactivates its owned job despite unavailable networking case %#",
    async (failure) => {
      expect(
        await run(`${activate} ${failure};
      SELECT eb_private.fn_hosted_dispatch_schedule(false);
      SELECT jsonb_build_array(${tick},(SELECT NOT active FROM cron.job),
        (SELECT NOT enabled FROM eb_private.hosted_dispatch));`),
      ).toEqual(["disabled", true, true]);
    },
  );

  it("deactivates an unscheduled configuration without creating a job or requiring extensions", async () => {
    expect(
      await run(`DROP SCHEMA net CASCADE; DROP SCHEMA cron CASCADE;
      SELECT eb_private.fn_hosted_dispatch_schedule(false);
      SELECT jsonb_build_array(${tick},(SELECT cron_job_id IS NULL AND NOT enabled FROM eb_private.hosted_dispatch));`),
    ).toEqual(["disabled", true]);
  });

  it.each([
    "command='SELECT 1'",
    "schedule='1 hour'",
    "database='unrelated'",
    "username='unrelated'",
    "jobname='unrelated'",
  ])(
    "refuses changed ownership metadata without modifying the job: %s",
    async (change) => {
      expect(
        await run(`${activate} UPDATE cron.job SET ${change};
      ${reject("eb_private.fn_hosted_dispatch_schedule(false)", "EB_DISPATCH_JOB_CONFLICT")}
      ${reject(`eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}')`, "EB_DISPATCH_JOB_CONFLICT")}
      ${reject(tick, "EB_DISPATCH_JOB_CONFLICT")}
      SELECT to_jsonb((SELECT enabled FROM eb_private.hosted_dispatch));`),
      ).toBe(true);
    },
  );

  it("queues only the fixed HTTPS worker using a public API key and protected bearer", async () => {
    expect(
      await run(`${activate} SELECT ${tick};
      SELECT jsonb_build_array(${tick},(SELECT jsonb_build_array(method,url,headers,convert_from(body,'UTF8'),timeout_milliseconds) FROM net.http_request_queue),
        (SELECT count(*) FROM net.http_request_queue),(SELECT last_outcome FROM eb_private.hosted_dispatch),
        (SELECT count(*) FROM public.jobs));`),
    ).toEqual([
      "pending",
      [
        "POST",
        `https://${reference}.supabase.co/functions/v1/eb-job-dispatch`,
        {
          apikey: publishable,
          Authorization: `Bearer ${credential}`,
          "Content-Type": "application/json",
        },
        "{}",
        65000,
      ],
      1,
      "queued",
      0,
    ]);
  });

  it("preserves the pending request across credential rotation and reactivation", async () => {
    expect(
      await run(`${activate} SELECT ${tick};
      SELECT set_config('synthetic.pending',${pending}::text,true);
      SELECT eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}_rotated');
      ${activate} SELECT jsonb_build_array(${tick},
      (SELECT pending_request_id::text=current_setting('synthetic.pending') FROM eb_private.hosted_dispatch),
      (SELECT count(*) FROM vault.secrets),(SELECT decrypted_secret='${credential}_rotated' FROM vault.decrypted_secrets),
      (SELECT count(*) FROM net.http_request_queue));`),
    ).toEqual(["pending", true, 1, true, 1]);
  });

  it.each([
    ["200", "false", "NULL", "accepted", 0],
    ["204", "false", "NULL", "http-error", 1],
    ["401", "false", "NULL", "http-error", 1],
    ["503", "false", "NULL", "http-error", 1],
    ["200", "true", "NULL", "transport-error", 1],
    ["NULL", "false", "'synthetic private diagnostic'", "transport-error", 1],
    ["999", "false", "NULL", "http-error", 1],
  ])(
    "observes HTTP status without treating it as job completion: %#",
    async (status, timeout, error, outcome, failures) => {
      expect(
        await run(`${activate} SELECT ${tick}; ${respond(String(status), String(timeout), String(error))}
      SELECT ${tick}; SELECT jsonb_build_array((SELECT jsonb_build_array(last_outcome,failures,last_status,
        pending_request_id IS NULL,pending_since IS NULL,next_run_at>clock_timestamp()) FROM eb_private.hosted_dispatch),
        (SELECT count(*) FROM net.http_request_queue),(SELECT count(*) FROM public.jobs),
        (SELECT count(*) FROM public.change_delivery WHERE delivered_at IS NOT NULL));`),
      ).toEqual([
        [
          outcome,
          failures,
          status === "NULL" || status === "999" ? null : Number(status),
          true,
          true,
          failures !== 0,
        ],
        0,
        0,
        0,
      ]);
    },
  );

  it("expires a lost response, removes only its owned queued request and waits before retry", async () => {
    expect(
      await run(`${activate} SELECT ${tick};
      INSERT INTO net.http_request_queue(method,url,headers,body,timeout_milliseconds) VALUES('POST','synthetic-unrelated','{}','',1);
      UPDATE eb_private.hosted_dispatch SET pending_since=clock_timestamp()-interval '76 seconds';
      SELECT ${tick}; SELECT jsonb_build_array(${tick},
        (SELECT last_outcome FROM eb_private.hosted_dispatch),(SELECT jsonb_agg(url) FROM net.http_request_queue));`),
    ).toEqual(["backoff", "expired", ["synthetic-unrelated"]]);
  });

  it("caps repeated transport backoff and resets after exact HTTP acceptance", async () => {
    expect(
      await run(`${activate}
      ${Array.from({ length: 8 }, () => `UPDATE eb_private.hosted_dispatch SET next_run_at=clock_timestamp(); SELECT ${tick}; ${respond("503")} SELECT ${tick};`).join("\n")}
      SELECT set_config('synthetic.capped',(SELECT (failures=6 AND next_run_at BETWEEN clock_timestamp()+interval '299 seconds' AND clock_timestamp()+interval '301 seconds')::text FROM eb_private.hosted_dispatch),true);
      UPDATE eb_private.hosted_dispatch SET next_run_at=clock_timestamp(); SELECT ${tick}; ${respond("200")} SELECT ${tick};
      SELECT jsonb_build_array(current_setting('synthetic.capped')::boolean,(SELECT failures FROM eb_private.hosted_dispatch));`),
    ).toEqual([true, 0]);
  });

  it("cleans at most 100 old owned cron records, preserving recent, active and unrelated history", async () => {
    expect(
      await run(`${activate}
      INSERT INTO cron.job_run_details(jobid,end_time) SELECT (SELECT cron_job_id FROM eb_private.hosted_dispatch),clock_timestamp()-interval '8 days' FROM generate_series(1,105);
      INSERT INTO cron.job_run_details(jobid,end_time) VALUES
        ((SELECT cron_job_id FROM eb_private.hosted_dispatch),clock_timestamp()),
        ((SELECT cron_job_id FROM eb_private.hosted_dispatch),NULL),(999999,clock_timestamp()-interval '8 days');
      SELECT ${tick}; SELECT jsonb_build_array((SELECT count(*) FROM cron.job_run_details),
        (SELECT count(*) FROM cron.job_run_details WHERE jobid=999999),(SELECT count(*) FROM cron.job_run_details WHERE end_time IS NULL));`),
    ).toEqual([8, 1, 1]);
  });

  it("refuses credential-bearing setup and dispatch when SQL logging is unsafe", async () => {
    expect(
      await run(`${activate} SET log_parameter_max_length_on_error=-1;
      ${reject(`eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}')`, "EB_SECRET_LOGGING_UNSAFE")}
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_SECRET_LOGGING_UNSAFE")}
      SELECT jsonb_build_array(${tick},(SELECT count(*) FROM net.http_request_queue));`),
    ).toEqual(["logging-unsafe", 0]);
  });

  it.each(["anon", "authenticated"])(
    "refuses exposed queue columns for %s",
    async (role) => {
      expect(
        await run(`GRANT SELECT(headers) ON net.http_request_queue TO ${role};
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_GRANTS_UNAVAILABLE")}
      SELECT to_jsonb((SELECT NOT enabled FROM eb_private.hosted_dispatch));`),
      ).toBe(true);
    },
  );

  it.each([
    "cron.schedule(text,text,text)",
    "net.http_post(text,jsonb,jsonb,jsonb,integer)",
  ])("refuses unavailable runtime routine %s", async (routine) => {
    expect(
      await run(`DROP FUNCTION ${routine};
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_RUNTIME_UNAVAILABLE")}
      SELECT to_jsonb((SELECT NOT enabled FROM eb_private.hosted_dispatch));`),
    ).toBe(true);
  });

  it.each(["anon", "authenticated", "service_role"])(
    "denies direct scheduler configuration/data/ticks to %s",
    async (role) => {
      expect(
        await run(`SELECT jsonb_build_array(
      has_table_privilege('${role}','eb_private.hosted_dispatch','SELECT,INSERT,UPDATE,DELETE'),
      has_function_privilege('${role}','eb_private.fn_hosted_dispatch_tick()','EXECUTE'),
      has_function_privilege('${role}','eb_private.fn_hosted_dispatch_configure(text,text,text)','EXECUTE'),
      has_function_privilege('${role}','eb_private.fn_hosted_dispatch_schedule(boolean)','EXECUTE'));`),
      ).toEqual([false, false, false, false]);
    },
  );

  it("rolls back a failed queue insertion and records only a safe transport outcome", async () => {
    expect(
      await run(`${activate}
      CREATE FUNCTION pg_temp.fail_queue() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'Synthetic private network diagnostic'; END $trigger$;
      CREATE TRIGGER tr_synthetic_queue_failure AFTER INSERT ON net.http_request_queue FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_queue();
      SELECT ${tick}; SELECT jsonb_build_array(${tick},(SELECT jsonb_build_array(last_outcome,failures,pending_request_id IS NULL) FROM eb_private.hosted_dispatch),
        (SELECT count(*) FROM net.http_request_queue));`),
    ).toEqual(["backoff", ["transport-error", 1, true], 0]);
  });

  it("fails closed for a missing Vault value without sending a request", async () => {
    expect(
      await run(`${activate} DELETE FROM vault.synthetic_values;
      SELECT jsonb_build_array(${tick},(SELECT count(*) FROM net.http_request_queue));`),
    ).toEqual(["transport-error", 0]);
  });

  it("rolls back credential rotation and cron deactivation if encrypted update fails", async () => {
    expect(
      await run(`${activate}
      CREATE FUNCTION pg_temp.fail_secret() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'Synthetic private Vault diagnostic'; END $trigger$;
      CREATE TRIGGER tr_synthetic_secret_failure BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_secret();
      ${reject(`eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}_rotated')`, "EB_SECRET_UNAVAILABLE")}
      SELECT jsonb_build_array((SELECT enabled FROM eb_private.hosted_dispatch),(SELECT active FROM cron.job),
        (SELECT decrypted_secret='${credential}' FROM vault.decrypted_secrets));`),
    ).toEqual([true, true, true]);
  });

  it("rolls back queue creation together with scheduler bookkeeping", async () => {
    expect(
      await run(`${activate} SAVEPOINT before_tick; SELECT ${tick}; ROLLBACK TO before_tick;
      SELECT jsonb_build_array((SELECT count(*) FROM net.http_request_queue),
        (SELECT pending_request_id IS NULL FROM eb_private.hosted_dispatch));`),
    ).toEqual([0, true]);
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`bounds concurrent ticks to one queue insertion under ${isolation}`, async () => {
      try {
        await sql(`${safeLogging} ${configure} ${activate}
          CREATE FUNCTION eb_private.synthetic_dispatch_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
          RETURN ${tick}; EXCEPTION WHEN serialization_failure THEN RETURN 'serialization'; END $race$;`);
        const results = await synchronizedSql(
          database,
          isolation,
          Array.from({ length: 2 }, () => ({
            prepare: safeLogging,
            run: "SELECT eb_private.synthetic_dispatch_race()",
          })),
        );
        expect(results.filter((result) => result === "queued")).toHaveLength(1);
        expect(
          results.every((result) =>
            ["queued", "pending", "busy", "serialization"].includes(result),
          ),
        ).toBe(true);
        expect(await sql("SELECT count(*) FROM net.http_request_queue")).toBe(
          "1",
        );
      } finally {
        await sql(
          "DELETE FROM eb_private.hosted_dispatch; DELETE FROM vault.secrets; DELETE FROM cron.job; DELETE FROM net.http_request_queue; DROP FUNCTION IF EXISTS eb_private.synthetic_dispatch_race();",
        );
      }
    });
  }
});
