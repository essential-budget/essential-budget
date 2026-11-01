import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  remember,
  completeSnapshotData,
  completeSnapshotCatalogs,
  refuse,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
const args = `'${job}','${token}',1`;
const request = { jobId: job, claimToken: token, claimFence: 1 };
const queue = `DELETE FROM public.job_attempts;UPDATE public.jobs SET state='queued',attempts=0,fence=0,lease_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL;`;
const claim = `public.fn_job_claim('{}')`;
const save = (name: string, expression: string) =>
  `SELECT set_config('synthetic.scheduler.${name}',(${expression})::text,true);`;
const saved = (name: string) =>
  `current_setting('synthetic.scheduler.${name}')::jsonb`;
const lease = `${saved("claim")}-ARRAY['state','kind','leaseExpiresAt']`;
const step = `public.fn_backup_job(${lease}||'{"operation":"next"}'::jsonb)`;
const yieldClaim = `public.fn_job_yield(${lease})`;
const expire = `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute' WHERE id='${job}';`;
const ready = `${remember}${completeSnapshotData}${completeSnapshotCatalogs}SELECT eb_private.fn_backup_image_prepare(${args});`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");
const fragment = `DO $fragment$ DECLARE c jsonb:=${lease};ctx jsonb;p jsonb;d jsonb;t uuid:=(c->>'claimToken')::uuid;f bigint:=(c->>'claimFence')::bigint;
BEGIN
  ctx:=eb_private.fn_backup_upload_context('${job}',t,f);
  p:=eb_private.fn_backup_snapshot_read('${job}',t,f,(ctx->'cursor'->>'row')::bigint,(ctx->'cursor'->>'byte')::bigint,1);
  d:=jsonb_build_object('id',gen_random_uuid(),'generationId',p->'generationId','entity',p->'entity','offset',p->'offset','rows',p->'rows',
    'start',ctx->'cursor','next',p->'next','plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256','ciphertextBytes',201,'ciphertextSha256',repeat('a',64));
  PERFORM eb_private.fn_backup_upload_reserve('${job}',t,f,d);
  PERFORM eb_private.fn_backup_upload_verify('${job}',t,f,(d->>'id')::uuid,201,repeat('a',64));
END $fragment$;`;
const advance = `${save("claim", claim)}SELECT ${step};${fragment}SELECT ${yieldClaim};`;
const cancel = `public.fn_job_cancel(jsonb_build_object('jobId','${job}','requestId','${id(98)}','expectedVersion',(public.fn_job_read(${json({ jobId: job })})->>'version')::bigint))`;
describe("registered hosted backup scheduler", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = (body: string) =>
    sql(`BEGIN;${seed}${body}ROLLBACK;`).then(parse);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("claims only registered backup work with server-owned fences and authenticated-only public creation", async () => {
    expect(
      await run(`${queue}${save("claim", claim)}SELECT jsonb_build_array(${saved("claim")}->'state',${saved("claim")}->'kind',${saved("claim")}->'claimFence',
    (SELECT jsonb_build_array(attempts,fence,progress_done,progress_total) FROM public.jobs),(SELECT progress_at_start FROM public.job_attempts),(has_function_privilege('authenticated','public.fn_backup_create(jsonb)','EXECUTE') AND NOT has_function_privilege('anon','public.fn_backup_create(jsonb)','EXECUTE') AND NOT has_function_privilege('service_role','public.fn_backup_create(jsonb)','EXECUTE')));`),
    ).toEqual(["claimed", "backup.generate", 1, [1, 1, 0, null], 0, true]);
    expect(
      await run(
        `${queue}UPDATE public.jobs SET kind='unregistered.external';SELECT ${claim};`,
      ),
    ).toEqual({ state: "idle" });
  });
  it("continues beyond the initial attempt allowance using only verified durable work", async () => {
    expect(
      await run(`${queue}${Array.from({ length: 8 }, () => advance).join("\n")}${save("claim", claim)}
    SELECT jsonb_build_array((SELECT jsonb_build_array(attempts,max_attempts,fence,progress_done) FROM public.jobs),
      (SELECT count(*) FROM public.job_attempts WHERE outcome='succeeded'),(SELECT progress_at_start FROM public.job_attempts WHERE outcome='started'),
      (SELECT completed_rows FROM eb_private.backup_upload_progress));`),
    ).toEqual([[9, 13, 9, 9], 8, 9, 0]);
  });
  it("still exhausts five stalled attempts after successful continuations", async () => {
    expect(
      await run(`${queue}${Array.from({ length: 3 }, () => advance).join("\n")}
    ${Array.from({ length: 5 }, () => `${save("claim", claim)}${expire}SELECT ${claim};UPDATE public.jobs SET next_run_at=clock_timestamp();`).join("\n")}
    SELECT jsonb_build_array((SELECT jsonb_build_array(state,attempts,max_attempts,progress_done) FROM public.jobs),
      (SELECT count(*) FROM public.job_attempts WHERE outcome='succeeded'),(SELECT count(*) FROM public.job_attempts WHERE outcome='retryable-error'),
      (SELECT count(*) FROM public.job_attempts WHERE outcome='permanent-error'),${claim});`),
    ).toEqual([["failed", 8, 8, 4], 3, 4, 1, { state: "idle" }]);
  });
  it("recovers a lost verified-byte acknowledgement after expiry without forgiving another no-progress attempt", async () => {
    expect(
      await run(`${queue}${save("claim", claim)}SELECT ${step};${fragment}${expire}${save("settled", claim)}${save("stale", yieldClaim)}${save("claim", claim)}${save("idle", yieldClaim)}
    SELECT jsonb_build_array(${saved("settled")},${saved("stale")},${saved("idle")},(SELECT jsonb_build_array(state,attempts,max_attempts,progress_done) FROM public.jobs),
      (SELECT jsonb_agg(progress_at_start ORDER BY attempt) FROM public.job_attempts));`),
    ).toEqual([
      { state: "settled", jobId: job },
      { state: "lease-lost" },
      { state: "no-progress" },
      ["running", 2, 6, 2],
      [0, 2],
    ]);
  });
  it("denies repeated reads and unchanged reservations any continuation", async () => {
    expect(
      await run(`${queue}${save("claim", claim)}${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}${save("result", yieldClaim)}
    SELECT jsonb_build_array(${saved("result")},(SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j));`),
    ).toEqual([{ state: "no-progress" }, true]);
    expect(
      await run(
        `${queue}${advance}${save("claim", claim)}SELECT ${step};SELECT ${step};${save("result", yieldClaim)}SELECT jsonb_build_array(${saved("result")},(SELECT max_attempts FROM public.jobs));`,
      ),
    ).toEqual([{ state: "no-progress" }, 6]);
  });
  it("rolls back late continuation and its attempt receipt against the original deadline", async () => {
    expect(
      await run(`SELECT public.fn_backup_job(${json({ ...request, operation: "next" })});
    CREATE FUNCTION pg_temp.delay_continuation() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN IF NEW.state='queued' THEN PERFORM pg_sleep(0.2);END IF;RETURN NEW;END $body$;
    CREATE TRIGGER tr_synthetic_continuation BEFORE UPDATE OF state ON public.jobs FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_continuation();
    UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '100 milliseconds';${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
    ${save("result", `public.fn_job_yield(${json(request)})`)}SELECT jsonb_build_array(${saved("result")},(SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),(SELECT outcome FROM public.job_attempts));`),
    ).toEqual([{ state: "lease-lost" }, true, "started"]);
  });
  it("rolls back earned continuation when event persistence fails", async () => {
    expect(
      await run(`SELECT public.fn_backup_job(${json({ ...request, operation: "next" })});${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
    CREATE FUNCTION pg_temp.fail_continuation() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN RAISE EXCEPTION 'Synthetic continuation persistence';END $body$;
    CREATE TRIGGER tr_synthetic_continuation BEFORE INSERT ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_continuation();
    ${refuse(`PERFORM public.fn_job_yield(${json(request)})`, "P0001", "Synthetic continuation persistence")}
    SELECT jsonb_build_array((SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),(SELECT outcome FROM public.job_attempts));`),
    ).toEqual([true, "started"]);
  });
  for (const operation of ["yield", "claim", "cancel"] as const)
    it(`reconciles publication before late ${operation} disposition`, async () => {
      const command =
        operation === "yield"
          ? `public.fn_job_yield(${json(request)})`
          : operation === "claim"
            ? claim
            : cancel;
      expect(
        await run(`${ready}SELECT eb_private.fn_backup_publish(${args});${operation === "claim" ? expire : ""}
     ${operation === "cancel" ? claims(1) : `UPDATE public.jobs SET cancel_requested_at=clock_timestamp();UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`}
     SELECT ${command};RESET ROLE;SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),(SELECT progress_done=progress_total FROM public.jobs),
      (SELECT outcome FROM public.job_attempts),(SELECT count(*) FROM eb_private.backup_publications));`),
      ).toEqual(["succeeded", null, true, "succeeded", 1]);
    });
  it("requires current ownership for backup status and cancellation while preserving personal actor isolation", async () => {
    expect(
      await run(`${claims(1)}SET LOCAL ROLE authenticated;SELECT public.fn_job_read(${json({ jobId: job })});RESET ROLE;
    UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';
    ${refuse(`PERFORM public.fn_job_read(${json({ jobId: job })})`, "42501", "EB_DENIED")}${refuse(`PERFORM ${cancel}`, "42501", "EB_DENIED")}SELECT to_jsonb(true);`),
    ).toBe(true);
    expect(
      await run(
        `${claims(4)}${refuse(`PERFORM public.fn_job_read(${json({ jobId: job })})`, "42501", "EB_DENIED")}SELECT to_jsonb(true);`,
      ),
    ).toBe(true);
  });
  it("cancels unpublished work with exact replay and refuses changed request fingerprints", async () => {
    expect(
      await run(`${claims(1)}${save("result", cancel)}${refuse(`PERFORM public.fn_job_cancel(${json({ jobId: job, requestId: id(98), expectedVersion: 2 })})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}RESET ROLE;SELECT jsonb_build_array(${saved("result")}->'job'->'state',(SELECT state FROM public.jobs),(SELECT outcome FROM public.job_attempts),
    public.fn_job_cancel(jsonb_build_object('jobId','${job}','requestId','${id(98)}','expectedVersion',1))=${saved("result")});`),
    ).toEqual(["cancelled", "cancelled", "cancelled", true]);
  });
  it("reconciles queued publication before exhausted allowance and late cancellation", async () => {
    for (const state of ["queued", "retry-wait"])
      expect(
        await run(`${ready}SELECT eb_private.fn_backup_publish(${args});SELECT eb_private.fn_job_settle(${args},'retry-wait','retry_later',false);
        UPDATE public.jobs SET state='${state}',max_attempts=attempts,next_run_at=clock_timestamp(),cancel_requested_at=clock_timestamp();
        UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';SELECT ${claim};
        SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT progress_done=progress_total FROM public.jobs),(SELECT outcome FROM public.job_attempts));`),
      ).toEqual(["succeeded", true, "retryable-error"]);
  });
  it("protects helper authority and refuses exhausted continuation counters without mutation", async () => {
    for (const body of [
      `eb_private.fn_job_continue(${args},false)`,
      `eb_private.fn_backup_job_reconcile(${args},false)`,
    ])
      expect(
        await run(
          `SET LOCAL ROLE service_role;DO $denied$ BEGIN BEGIN PERFORM ${body};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected private helper denial';END $denied$;SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    expect(
      await run(`SELECT public.fn_backup_job(${json({ ...request, operation: "next" })});UPDATE public.jobs SET max_attempts=9007199254740991;${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
      ${refuse(`PERFORM public.fn_job_yield(${json(request)})`, "22003", "EB_JOB_CONTINUATION_EXHAUSTED")}
      SELECT to_jsonb(to_jsonb(j)=${saved("before")}) FROM public.jobs j;`),
    ).toBe(true);
  });
  it("refuses revoked, cancelled and malformed queued work before issuing a claim", async () => {
    for (const [change, state, code] of [
      [
        `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
        "failed",
        "denied",
      ],
      [
        "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
        "cancelled",
        "cancelled",
      ],
      [
        "UPDATE public.jobs SET parameters='{\"unexpected\":true}';",
        "failed",
        "unexpected",
      ],
    ])
      expect(
        await run(
          `${queue}${change}SELECT ${claim};SELECT jsonb_build_array(state,error_code,attempts) FROM public.jobs;`,
        ),
      ).toEqual([state, code, 0]);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`awards exactly one continuation to concurrent yields at ${isolation}`, async () => {
      await sql(
        `${seed}SELECT public.fn_backup_job(${json({ ...request, operation: "next" })});`,
      );
      try {
        const call = `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.scheduler.race',public.fn_job_yield(${json(request)})::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.scheduler.race','"retry"',true);END $race$;SELECT current_setting('synthetic.scheduler.race')`;
        const results = await synchronizedSql(database, isolation, [
          { prepare: "", run: call },
          { prepare: "", run: call },
        ]);
        const states = [];
        for (const result of results) {
          const v: unknown = JSON.parse(result);
          states.push(
            v === "retry"
              ? parse(
                  await sql(`SELECT public.fn_job_yield(${json(request)});`),
                )
              : v,
          );
        }
        expect(states).toEqual(
          expect.arrayContaining([
            { state: "yielded" },
            { state: "lease-lost" },
          ]),
        );
        expect(
          parse(
            await sql(
              "SELECT jsonb_build_array((SELECT jsonb_build_array(state,attempts,max_attempts,progress_done) FROM public.jobs),(SELECT outcome FROM public.job_attempts));",
            ),
          ),
        ).toEqual([["queued", 1, 6, 1], "succeeded"]);
      } finally {
        await sql(
          "DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;",
        );
      }
    });
});
