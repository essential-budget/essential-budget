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
const networkSetup = readFileSync("supabase/hosted-dispatch-setup.sql", "utf8");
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
      readFileSync("scripts/tests/hosted-dispatch-fixture.sql", "utf8") +
        networkSetup,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("persists safe logging on the actual installation role and verifies a fresh connection", async () => {
    expect(
      parse(
        await sql(`SELECT jsonb_build_array(
      eb_private.fn_secret_logging_safe(),
      current_setting('auto_explain.log_min_duration')='-1',
      EXISTS(SELECT 1 FROM pg_db_role_setting WHERE setrole=current_user::regrole
        AND setdatabase=0 AND setconfig @> ARRAY['auto_explain.log_min_duration=-1',
          'log_parameter_max_length_on_error=0']));`),
      ),
    ).toEqual([true, true, true]);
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

  it("pins the supported API boundary while managed PUBLIC queue grants remain", async () => {
    expect(
      await run(
        `ALTER ROLE authenticator RESET pgrst.db_schemas;
      GRANT USAGE ON SCHEMA net TO PUBLIC;
      GRANT ALL ON ALL TABLES IN SCHEMA net TO PUBLIC;
      GRANT SELECT(headers) ON net.http_request_queue TO authenticated;
      CREATE FUNCTION net.synthetic_response_reader() RETURNS jsonb LANGUAGE sql SECURITY DEFINER
        SET search_path=pg_catalog AS 'SELECT headers FROM net.http_request_queue LIMIT 1';
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA net TO PUBLIC;
      ${reject("eb_private.fn_hosted_dispatch_runtime()", "EB_DISPATCH_GRANTS_UNAVAILABLE")}
      ${networkSetup}
      SELECT jsonb_build_array(
        has_table_privilege('authenticated','net.http_request_queue','SELECT'),
        has_any_column_privilege('authenticated','net.http_request_queue','SELECT'),
        has_function_privilege('authenticated','net.synthetic_response_reader()','EXECUTE'),
        (SELECT setconfig @> ARRAY['pgrst.db_schemas=public','pgrst.db_pre_config=',
          'pgrst.db_extra_search_path=public,extensions'] FROM pg_db_role_setting
          WHERE setrole='authenticator'::regrole AND setdatabase=0),
        (SELECT count(*) FROM eb_private.hosted_dispatch));`,
        "",
      ),
    ).toEqual([true, true, true, true, 0]);
  });

  it.each([
    "ALTER ROLE authenticator RESET pgrst.db_schemas",
    "ALTER ROLE authenticator SET pgrst.db_schemas='public,net'",
    "ALTER ROLE authenticator SET pgrst.db_schemas='net,public'",
    "ALTER ROLE authenticator SET pgrst.db_schema='net'",
    "ALTER ROLE authenticator RESET pgrst.db_extra_search_path",
    "ALTER ROLE authenticator SET pgrst.db_extra_search_path='public,net'",
    "ALTER ROLE authenticator RESET pgrst.db_pre_config",
    "ALTER ROLE authenticator SET pgrst.db_pre_config='public.synthetic_config'",
    "DO $change$ BEGIN EXECUTE format('ALTER ROLE authenticator IN DATABASE %I SET pgrst.db_schemas=%L',current_database(),'public,net'); END $change$",
    "DO $change$ BEGIN EXECUTE format('ALTER ROLE authenticator IN DATABASE %I SET pgrst.db_extra_search_path=%L',current_database(),'net'); END $change$",
    "DO $change$ BEGIN EXECUTE format('ALTER ROLE authenticator IN DATABASE %I SET pgrst.db_pre_config=%L',current_database(),'public.synthetic_config'); END $change$",
  ])(
    "refuses API exposure or overriding configuration case %# before dispatch",
    async (change) => {
      expect(
        await run(`${change};
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_GRANTS_UNAVAILABLE")}
      SELECT jsonb_build_array((SELECT NOT enabled FROM eb_private.hosted_dispatch),
        (SELECT count(*) FROM net.http_request_queue));`),
      ).toEqual([true, 0]);
    },
  );

  it("rechecks the API boundary on an already enabled schedule before queuing credentials", async () => {
    expect(
      await run(`${activate} ALTER ROLE authenticator SET pgrst.db_schemas='public,net';
      ${reject(tick, "EB_DISPATCH_GRANTS_UNAVAILABLE")}
      SELECT to_jsonb((SELECT count(*) FROM net.http_request_queue));`),
    ).toBe(0);
  });

  it("refuses an unsafe database-specific override instead of masking it with setup", async () => {
    expect(
      await run(
        `DO $control$ BEGIN
      EXECUTE format('ALTER ROLE authenticator IN DATABASE %I SET pgrst.db_schemas=%L',current_database(),'net');
      BEGIN EXECUTE $command$${networkSetup}$command$;
      EXCEPTION WHEN SQLSTATE '55000' THEN
        IF SQLERRM='EB_DISPATCH_GRANTS_UNAVAILABLE' THEN RETURN; END IF; RAISE;
      END;
      RAISE EXCEPTION 'Expected overriding setup refusal'; END $control$;
      SELECT to_jsonb((SELECT count(*) FROM eb_private.hosted_dispatch));`,
        "",
      ),
    ).toBe(0);
  });

  it("requires an active dispatcher to be stopped explicitly before setup", async () => {
    expect(
      await run(`${activate}
      DO $control$ BEGIN
        BEGIN EXECUTE $command$${networkSetup}$command$;
        EXCEPTION WHEN SQLSTATE '55000' THEN
          IF SQLERRM='EB_DISPATCH_SETUP_UNAVAILABLE' THEN RETURN; END IF; RAISE;
        END;
        RAISE EXCEPTION 'Expected active setup refusal';
      END $control$;
      SELECT jsonb_build_array((SELECT enabled FROM eb_private.hosted_dispatch),
        (SELECT active FROM cron.job));`),
    ).toEqual([true, true]);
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
        jobname IS NULL AND schedule='10 seconds' AND NOT active
        AND command='SELECT eb_private.fn_hosted_dispatch_tick();'
        AND database=current_database() AND username=current_user)) FROM cron.job));`),
    ).toEqual(["disabled", [1, true]]);
  });

  it("preserves an existing unrelated named schedule when creating its own fresh job", async () => {
    expect(
      await run(`SELECT cron.schedule('eb-job-dispatch','0 * * * *','SELECT 1');
      ${activate}
      SELECT jsonb_build_array((SELECT cron_job_id IS NOT NULL AND enabled FROM eb_private.hosted_dispatch),
        (SELECT command='SELECT 1' AND schedule='0 * * * *' FROM cron.job WHERE jobname='eb-job-dispatch'),
        (SELECT count(*) FROM cron.job WHERE jobname IS NULL));`),
    ).toEqual([true, true, 1]);
  });

  it("uses extension operations when the trusted caller has only SELECT on the cron catalog", async () => {
    expect(
      await run(`CREATE ROLE synthetic_dispatch_operator;
      GRANT USAGE ON SCHEMA eb_private,cron,net TO synthetic_dispatch_operator;
      GRANT SELECT,UPDATE ON eb_private.hosted_dispatch TO synthetic_dispatch_operator;
      GRANT SELECT ON cron.job TO synthetic_dispatch_operator;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA cron TO synthetic_dispatch_operator;
      GRANT EXECUTE ON FUNCTION eb_private.fn_hosted_dispatch_runtime(),eb_private.fn_secret_logging_safe(),
        eb_private.fn_hosted_dispatch_owned(bigint),eb_private.fn_hosted_dispatch_schedule(boolean) TO synthetic_dispatch_operator;
      SET LOCAL ROLE synthetic_dispatch_operator;
      ${activate} SELECT eb_private.fn_hosted_dispatch_schedule(false);
      SELECT jsonb_build_array(has_table_privilege(current_user,'cron.job','UPDATE,DELETE,MAINTAIN'),
        (SELECT NOT enabled FROM eb_private.hosted_dispatch),(SELECT NOT active AND username=current_user FROM cron.job));`),
    ).toEqual([false, true, true]);
  });

  it.each([
    "eb_private.fn_hosted_dispatch_schedule(true)",
    "eb_private.fn_hosted_dispatch_schedule(false)",
    `eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${credential}_rotated')`,
  ])(
    "rolls back metadata changes made during the supported cron update case %#",
    async (operation) => {
      expect(
        await run(`${activate}
      CREATE FUNCTION pg_temp.corrupt_cron_metadata() RETURNS trigger LANGUAGE plpgsql AS $trigger$
        BEGIN NEW.command='SELECT 1'; RETURN NEW; END $trigger$;
      CREATE TRIGGER synthetic_cron_metadata BEFORE UPDATE ON cron.job FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_cron_metadata();
      ${reject(operation, "EB_DISPATCH_JOB_CONFLICT")}
      SELECT jsonb_build_array((SELECT enabled FROM eb_private.hosted_dispatch),
        (SELECT active AND command='SELECT eb_private.fn_hosted_dispatch_tick();' FROM cron.job),
        (SELECT decrypted_secret='${credential}' FROM vault.decrypted_secrets));`),
      ).toEqual([true, true, true]);
    },
  );

  it.each([
    "DROP FUNCTION net.http_post(text,jsonb,jsonb,jsonb,integer)",
    "ALTER ROLE authenticator RESET pgrst.db_schemas",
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

  it("queues only the fixed HTTPS worker using a public API key and protected Basic credential", async () => {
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
          Authorization: "Basic " + btoa("eb-job-dispatch:" + credential),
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

  it("encodes the longest allowed scheduler credential without folded header lines", async () => {
    const longest = "sb_secret_" + "s".repeat(502);
    expect(
      await run(
        `${activate} SELECT ${tick};
      SELECT to_jsonb((SELECT headers->>'Authorization' FROM net.http_request_queue));`,
        `SELECT eb_private.fn_hosted_dispatch_configure('${reference}','${publishable}','${longest}');`,
      ),
    ).toBe("Basic " + btoa("eb-job-dispatch:" + longest));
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

  it.each(["anon", "authenticated", "service_role"])(
    "refuses a directly connectable application role %s",
    async (role) => {
      expect(
        await run(`ALTER ROLE ${role} LOGIN;
      ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_GRANTS_UNAVAILABLE")}
      SELECT to_jsonb((SELECT NOT enabled FROM eb_private.hosted_dispatch));`),
      ).toBe(true);
    },
  );

  it.each(["SUPERUSER", "CREATEROLE"])(
    "refuses application role escalation through %s",
    async (privilege) => {
      expect(
        await run(`ALTER ROLE authenticated ${privilege};
        ${reject("eb_private.fn_hosted_dispatch_schedule(true)", "EB_DISPATCH_GRANTS_UNAVAILABLE")}
        SELECT to_jsonb((SELECT count(*) FROM net.http_request_queue));`),
      ).toBe(0);
    },
  );

  it.each([
    "cron.schedule(text,text)",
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
    it(`creates one fresh owned schedule under concurrent ${isolation} activation`, async () => {
      try {
        await sql(`${safeLogging} ${configure}
          CREATE FUNCTION eb_private.synthetic_activation_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            PERFORM eb_private.fn_hosted_dispatch_schedule(true); RETURN 'active';
            EXCEPTION WHEN serialization_failure THEN RETURN 'serialization'; END $race$;`);
        const results = await synchronizedSql(
          database,
          isolation,
          Array.from({ length: 2 }, () => ({
            prepare: safeLogging,
            run: "SELECT eb_private.synthetic_activation_race()",
          })),
        );
        expect(results).toContain("active");
        expect(
          results.every((value) => ["active", "serialization"].includes(value)),
        ).toBe(true);
        expect(
          parse(
            await sql(`SELECT jsonb_build_array((SELECT count(*) FROM cron.job),
          (SELECT enabled AND cron_job_id=(SELECT jobid FROM cron.job) FROM eb_private.hosted_dispatch));`),
          ),
        ).toEqual([1, true]);
      } finally {
        await sql(
          "DELETE FROM eb_private.hosted_dispatch; DELETE FROM vault.secrets; DELETE FROM cron.job; DROP FUNCTION IF EXISTS eb_private.synthetic_activation_race();",
        );
      }
    });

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
