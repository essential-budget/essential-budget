import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireBackupJob } from "../../packages/core/src/backup-job.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  remember,
  refuse,
  completeSnapshotData,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const next = { ...claim, operation: "next" };
const rpc = (input: unknown = next) => `public.fn_backup_job(${json(input)})`;
const args = `'${job}','${token}',1`;
const catalogs = `DO $catalogs$ DECLARE part jsonb; bytes bigint; result jsonb;
BEGIN FOR i IN 1..5 LOOP
  part:=eb_private.fn_backup_catalog_prepare(${args});
  IF part->>'state'='catalog-complete' THEN RETURN;END IF;
  IF part->>'state'<>'catalog-prepared' THEN RAISE EXCEPTION 'Expected catalog work';END IF;
  bytes:=184+(part->>'plaintextBytes')::bigint+16*(((part->>'plaintextBytes')::bigint+65535)/65536);
  result:=eb_private.fn_backup_catalog_reserve(${args},(part->>'id')::uuid,bytes,repeat('b',64));
  result:=eb_private.fn_backup_catalog_verify(${args},(part->>'id')::uuid,bytes,repeat('b',64));
  IF result->>'state'<>'catalog-verified' THEN RAISE EXCEPTION 'Expected catalog verification';END IF;
END LOOP;RAISE EXCEPTION 'Catalog work exceeded test bound';END $catalogs$;`;
const ready = `${remember}${completeSnapshotData}${catalogs}SELECT eb_private.fn_backup_image_prepare(${args});`;
const current = `(SELECT generation_id FROM eb_private.backup_snapshots WHERE job_id='${job}')`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-1) ?? "");
const save = (name: string, expression: string) =>
  `SELECT set_config('synthetic.job.${name}',(${expression})::text,true);`;
const saved = (name: string) =>
  `current_setting('synthetic.job.${name}')::jsonb`;
const denied = (body: string) =>
  `DO $denied$ BEGIN BEGIN ${body};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected private denial';END $denied$;`;
describe("durable backup job phase and settlement boundary", () => {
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
  it("captures once and replays the durable phase without fabricated percentage or completion", async () => {
    const result = await run(`${save("first", rpc())}${save("second", rpc())}
      SELECT jsonb_build_object('first',${saved("first")},'same',${saved("first")}=${saved("second")},
      'snapshots',(SELECT count(*) FROM eb_private.backup_snapshots),'rows',(SELECT count(*) FROM eb_private.backup_snapshot_rows),
      'job',(SELECT jsonb_build_array(state,progress_done,progress_total) FROM public.jobs),'current',(SELECT count(*) FROM public.backup_current));`);
    expect(result).toMatchObject({
      first: {
        state: "backup-work",
        jobId: job,
        phase: "data",
        progressDone: 1,
      },
      same: true,
      snapshots: 1,
      rows: 2,
      job: ["running", 1, null],
      current: 0,
    });
  });
  it("selects data, catalogs and images from committed state then publishes and settles atomically", async () => {
    expect(
      await run(`${save("data", rpc())}${completeSnapshotData}${save("catalog", rpc())}${catalogs}${save("image", rpc())}
      SELECT eb_private.fn_backup_image_prepare(${args});${save("complete", rpc())}${save("replay", rpc())}
      SELECT jsonb_build_object('phases',jsonb_build_array(${saved("data")}->'phase',${saved("catalog")}->'phase',${saved("image")}->'phase'),
        'complete',${saved("complete")}->'state','replay',${saved("replay")},'identity',${saved("complete")}->>'generationId'=${current}::text,
        'progress',(SELECT progress_done=s.byte_count+4 AND progress_total=progress_done FROM public.jobs CROSS JOIN eb_private.backup_snapshots s),
        'settled',(SELECT state='succeeded' AND finished_at IS NOT NULL AND lease_token IS NULL FROM public.jobs),
        'attempt',(SELECT outcome='succeeded' AND finished_at IS NOT NULL FROM public.job_attempts),
        'published',(SELECT count(*) FROM eb_private.backup_publications));`),
    ).toEqual({
      phases: ["data", "catalog", "image"],
      complete: "complete",
      replay: { state: "lease-lost", jobId: job },
      identity: true,
      progress: true,
      settled: true,
      attempt: true,
      published: 1,
    });
  });
  it("counts verified byte fragments even when no source row completes", async () => {
    expect(
      await run(`SELECT ${rpc()};DO $fragment$ DECLARE p jsonb;d jsonb;BEGIN
      p:=eb_private.fn_backup_snapshot_read(${args},1,0,1);
      IF p->>'rows'<>'0' THEN RAISE EXCEPTION 'Expected incomplete row fragment';END IF;
      d:=jsonb_build_object('id','${id(91)}','generationId',p->'generationId','entity',p->'entity','offset',p->'offset','rows',p->'rows',
        'start',jsonb_build_object('row',1,'byte',0),'next',p->'next','plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256','ciphertextBytes',201,'ciphertextSha256',repeat('a',64));
      PERFORM eb_private.fn_backup_upload_reserve(${args},d);END $fragment$;
      ${save("reserved", rpc())}SELECT eb_private.fn_backup_upload_verify(${args},'${id(91)}',201,repeat('a',64));${save("verified", rpc())}
      SELECT jsonb_build_array(${saved("reserved")}->'progressDone',${saved("verified")}->'progressDone',(SELECT completed_rows FROM eb_private.backup_upload_progress));`),
    ).toEqual([1, 2, 0]);
  });
  it("settles only registered known failures and preserves their public error codes", async () => {
    for (const errorCode of [
      "invalid_image",
      "file_unavailable",
      "recovery_required",
      "dependency_conflict",
      "invalid_input",
    ]) {
      const failure = { ...claim, operation: "fail", errorCode };
      expect(
        await run(`SELECT ${rpc()};${save("result", rpc(failure))}SELECT jsonb_build_array(${saved("result")},
        (SELECT jsonb_build_array(state,error_code,lease_token IS NULL,finished_at IS NOT NULL) FROM public.jobs),
        eb_private.fn_job_json('${job}')->'error'->'code',(SELECT count(*) FROM public.backup_current));`),
      ).toEqual([
        { state: "failed", jobId: job },
        ["failed", errorCode, true, true],
        errorCode,
        0,
      ]);
    }
    expect(
      await run(
        `UPDATE public.jobs SET kind='search.reindex';${refuse(`PERFORM eb_private.fn_job_settle(${args},'failed','invalid_image',false)`, "22023", "EB_INVALID_INPUT")}SELECT to_jsonb(state='running') FROM public.jobs;`,
      ),
    ).toBe(true);
  });
  it("reports missing recovery material and unsupported dependencies without capturing incomplete content", async () => {
    for (const [change, code] of [
      ["DELETE FROM eb_private.budget_recovery_keys;", "recovery_required"],
      [
        `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at) VALUES('${id(94)}','${budget}','document','confirmed','application/pdf',repeat('a',64),100,clock_timestamp());`,
        "dependency_conflict",
      ],
    ])
      expect(
        await run(
          `${change}SELECT ${rpc()};SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),(SELECT count(*) FROM eb_private.backup_snapshots));`,
        ),
      ).toEqual(["failed", code, 0]);
  });
  it("refuses expired, forged and missing claims without renewing or creating state", async () => {
    for (const [change, input] of [
      [
        "UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';",
        next,
      ],
      ["", { ...next, claimToken: id(90) }],
      ["", { ...next, claimFence: 2 }],
      ["", { ...next, jobId: id(90) }],
    ] as const)
      expect(
        await run(`${change}${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}${save("result", rpc(input))}
      SELECT jsonb_build_array(${saved("result")},(SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),(SELECT count(*) FROM eb_private.backup_snapshots));`),
      ).toEqual([{ state: "lease-lost", jobId: input.jobId }, true, 0]);
  });
  it("settles cancellation and revoked ownership before unpublished work advances", async () => {
    for (const [change, state, code] of [
      [
        "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
        "cancelled",
        "cancelled",
      ],
      [
        `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
        "denied",
        "denied",
      ],
    ])
      expect(
        await run(
          `${remember}${change}${save("result", rpc())}SELECT jsonb_build_array(${saved("result")},(SELECT error_code FROM public.jobs),(SELECT count(*) FROM public.backup_current));`,
        ),
      ).toEqual([{ state, jobId: job }, code, 0]);
  });
  it("reconciles an existing publication before later cancellation, revocation or a failure report", async () => {
    for (const change of [
      "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
      `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
    ])
      expect(
        await run(`${ready}SELECT eb_private.fn_backup_publish(${args});${change}${save("result", rpc({ ...claim, operation: "fail", errorCode: "file_unavailable" }))}
        SELECT jsonb_build_array(${saved("result")}->'state',(SELECT state FROM public.jobs),(SELECT count(*) FROM eb_private.backup_publications),(SELECT error_code FROM public.jobs));`),
      ).toEqual(["complete", "succeeded", 1, null]);
  });
  it("rolls back publication and settlement together if event persistence fails", async () => {
    expect(
      await run(`${ready}${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
      CREATE FUNCTION pg_temp.fail_job_delivery() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN RAISE EXCEPTION 'Synthetic settlement persistence failure';END $body$;
      CREATE TRIGGER tr_synthetic_job_delivery BEFORE INSERT ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_job_delivery();
      ${refuse(`PERFORM ${rpc()}`, "P0001", "Synthetic settlement persistence failure")}
      SELECT jsonb_build_array((SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),(SELECT count(*) FROM public.backup_current),
        (SELECT count(*) FROM eb_private.backup_publications),(SELECT state FROM public.backup_generations),(SELECT outcome FROM public.job_attempts));`),
    ).toEqual([true, 0, 0, "pending", "started"]);
  });
  for (const phase of ["capture", "publish"] as const)
    it(`rolls back a late ${phase} and heartbeat against the original lease deadline`, async () => {
      const table =
        phase === "capture"
          ? "public.backup_generations"
          : "eb_private.backup_publications";
      expect(
        await run(`${phase === "publish" ? ready : ""}
        CREATE FUNCTION pg_temp.delay_backup_write() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN PERFORM pg_sleep(0.2);RETURN NEW;END $body$;
        CREATE TRIGGER tr_synthetic_backup_delay BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_backup_write();
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '100 milliseconds';${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
        ${save("result", rpc())}SELECT jsonb_build_array(${saved("result")},(SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),
          (SELECT count(*) FROM public.backup_current),(SELECT count(*) FROM eb_private.backup_publications),(SELECT count(*) FROM eb_private.backup_snapshots));`),
      ).toEqual([
        { state: "lease-lost", jobId: job },
        true,
        0,
        0,
        phase === "publish" ? 1 : 0,
      ]);
    });
  it("cancels superseded work while retaining the newer good recovery pointer", async () => {
    const newerJob = id(95),
      newerToken = id(96);
    expect(
      await run(`${ready}
      INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
        SELECT '${newerJob}',actor_id,scope_kind,scope_id,kind,'synthetic-newer-job',input_revision,'running',1,1,'${newerToken}',clock_timestamp(),clock_timestamp()+interval '1 minute' FROM public.jobs WHERE id='${job}';
      INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${newerJob}',1,1);SELECT pg_sleep(0.01);
      ${ready.replaceAll(job, newerJob).replaceAll(token, newerToken)}
      SELECT public.fn_backup_job(${json({ operation: "next", jobId: newerJob, claimToken: newerToken, claimFence: 1 })});
      ${save("result", rpc())}SELECT jsonb_build_array(${saved("result")},
        (SELECT jsonb_build_array(state,error_code) FROM public.jobs WHERE id='${job}'),
        (SELECT c.generation_id=s.generation_id FROM public.backup_current c CROSS JOIN eb_private.backup_snapshots s WHERE s.job_id='${newerJob}'),
        (SELECT count(*) FROM eb_private.backup_publications));`),
    ).toEqual([
      { state: "cancelled", jobId: job },
      ["cancelled", "conflict"],
      true,
      1,
    ]);
  });
  it("refuses malformed commands, wrong kinds and missing attempt receipts", async () => {
    for (const input of [
      null,
      {},
      { ...next, operation: "capture" },
      { ...next, progressDone: 1 },
      { ...next, claimFence: 0 },
      { ...next, claimFence: 1.5 },
      { ...next, claimFence: 9007199254740992 },
      { ...next, claimToken: "bad" },
      { ...next, operation: "fail", errorCode: "transport_outcome_unknown" },
    ])
      expect(
        await run(
          `${refuse(`PERFORM ${rpc(input)}`, "22023", "EB_INVALID_INPUT")}SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    expect(
      await run(
        `UPDATE public.jobs SET kind='search.reindex';${refuse(`PERFORM ${rpc()}`, "22023", "EB_INVALID_INPUT")}SELECT to_jsonb(true);`,
      ),
    ).toBe(true);
    expect(
      await run(
        `DELETE FROM public.job_attempts;${refuse(`PERFORM ${rpc()}`, "55000", "EB_JOB_ATTEMPT_MISSING")}SELECT to_jsonb(true);`,
      ),
    ).toBe(true);
    expect(
      await run(
        `UPDATE public.jobs SET parameters='{"unexpected":true}';SELECT ${rpc()};SELECT jsonb_build_array(state,error_code) FROM public.jobs;`,
      ),
    ).toEqual(["failed", "unexpected"]);
  });
  it("denies browser roles and all direct helper access while leaving public creation unregistered", async () => {
    for (const role of ["anon", "authenticated"])
      expect(
        await run(
          `SET LOCAL ROLE ${role};${denied(`PERFORM ${rpc()}`)}SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    for (const body of [
      `eb_private.fn_backup_job_allowed('${id(1)}','${budget}')`,
      `eb_private.fn_backup_job_progress('${job}')`,
      `eb_private.fn_registered_job_preflight('${job}')`,
    ])
      expect(
        await run(
          `SET LOCAL ROLE service_role;${denied(`PERFORM ${body}`)}SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    expect(
      await run(
        `SET LOCAL ROLE service_role;SELECT ${rpc()};RESET ROLE;SELECT jsonb_build_array(to_regprocedure('public.fn_backup_create(jsonb)') IS NULL,public.fn_job_claim('{}')->>'state');`,
      ),
    ).toEqual([true, "idle"]);
  });
  it("refuses regressing or overflowing authoritative progress without changing the claim", async () => {
    expect(
      await run(`${remember}UPDATE public.jobs SET progress_done=2;${save("before", "(SELECT to_jsonb(j) FROM public.jobs j)")}
      ${refuse(`PERFORM ${rpc()}`, "55000", "EB_BACKUP_CURSOR_CONFLICT")}SELECT to_jsonb(to_jsonb(j)=${saved("before")}) FROM public.jobs j;`),
    ).toBe(true);
    expect(
      await run(`${remember}INSERT INTO eb_private.backup_upload_progress(generation_id,completed_bytes) VALUES(${current},9007199254740991);
      ${refuse(`PERFORM eb_private.fn_backup_job_progress('${job}')`, "22003", "EB_JOB_PROGRESS_OVERFLOW")}SELECT to_jsonb(true);`),
    ).toBe(true);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes duplicate capture at ${isolation} and keeps one durable generation`, async () => {
      await sql(seed);
      try {
        const call = `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.backup.job.race',${rpc()}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.backup.job.race','"retry"',true);END $race$;SELECT current_setting('synthetic.backup.job.race')`;
        const results = await synchronizedSql(database, isolation, [
          { prepare: "", run: call },
          { prepare: "", run: call },
        ]);
        const committed = [];
        for (const result of results) {
          const value: unknown = JSON.parse(result);
          committed.push(
            requireBackupJob(
              next,
              value === "retry"
                ? parse(
                    await sql(
                      `SET ROLE service_role;SELECT ${rpc()};RESET ROLE;`,
                    ),
                  )
                : value,
            ),
          );
        }
        expect(committed[0]).toEqual(committed[1]);
        expect(committed[0]).toMatchObject({
          state: "backup-work",
          phase: "data",
          progressDone: 1,
        });
        expect(
          parse(
            await sql(
              "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_snapshots),(SELECT count(*) FROM public.backup_generations),(SELECT count(*) FROM eb_private.backup_snapshot_rows));",
            ),
          ),
        ).toEqual([1, 1, 2]);
      } finally {
        await sql(
          "DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;",
        );
      }
    });
});
