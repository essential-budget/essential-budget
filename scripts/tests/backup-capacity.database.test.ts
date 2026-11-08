import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  accountSeed,
  imageSeed,
  remember,
  completeSnapshotData,
  completeSnapshotCatalogs,
  generation,
  refuse,
} from "./backup-snapshot-fixture.js";
import { backupCapacity, startBackupJob } from "./backup-capacity-fixture.js";

const claim = { jobId: job, claimToken: token, claimFence: 1 };
const next = `public.fn_backup_job(${json({ ...claim, operation: "next" })})`;
const start = (capacity: string = backupCapacity) =>
  `public.fn_backup_job(${json({ ...claim, operation: "start" })}||jsonb_build_object('capacity',${capacity}))`;
const required = `eb_private.fn_backup_capacity_required('${budget}')`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-1) ?? "");
const saved = (name: string) =>
  `current_setting('synthetic.capacity.${name}')::jsonb`;
const save = (name: string, value: string) =>
  `SELECT set_config('synthetic.capacity.${name}',(${value})::text,true);`;
describe("fenced hosted backup capacity admission", () => {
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
  it("requests observation without creating a snapshot, generation or pin", async () => {
    expect(
      await run(`${save("first", next)}${save("replay", next)}SELECT jsonb_build_object(
      'first',${saved("first")},'replay',${saved("replay")},
      'snapshots',(SELECT count(*) FROM eb_private.backup_snapshots),
      'generations',(SELECT count(*) FROM public.backup_generations),
      'pins',(SELECT count(*) FROM public.object_pins),'progress',(SELECT progress_done FROM public.jobs));`),
    ).toEqual({
      first: { state: "backup-capacity", jobId: job },
      replay: { state: "backup-capacity", jobId: job },
      snapshots: 0,
      generations: 0,
      pins: 0,
      progress: 0,
    });
  });
  it("uses the same exact serialized rows for estimates and coherent capture", async () => {
    const result =
      await run(`${accountSeed}${imageSeed}${save("required", required)}
      ${save("rows", `(SELECT jsonb_agg(jsonb_build_object('entity',entity,'record_key',record_key,'payload',payload) ORDER BY entity,record_key) FROM eb_private.backup_source_rows WHERE source_budget_id='${budget}')`)}
      SELECT ${start()};SELECT jsonb_build_object('estimate',${saved("required")},
        'estimateMatches',(SELECT ${saved("required")}::numeric=67108864+4*byte_count+2048*row_count FROM eb_private.backup_snapshots),'rows',(SELECT row_count FROM eb_private.backup_snapshots),
        'equal',${saved("rows")}=(SELECT jsonb_agg(jsonb_build_object('entity',entity,'record_key',record_key,'payload',payload) ORDER BY entity,record_key) FROM eb_private.backup_snapshot_rows),
        'balance',(SELECT payload::jsonb->>'balance' FROM eb_private.backup_snapshot_rows WHERE entity='account'),
        'privateView',(SELECT reloptions @> ARRAY['security_invoker=true'] FROM pg_class WHERE oid='eb_private.backup_source_rows'::regclass));`);
    expect(result).toMatchObject({
      equal: true,
      estimateMatches: true,
      rows: 4,
      balance: "9007199254740991",
      privateView: true,
    });
    expect(result).toHaveProperty("estimate");
  });
  it("admits exact required headroom, refuses one byte less and never stages partial data", async () => {
    expect(
      await run(`SELECT ${start(`${backupCapacity}||jsonb_build_object('availableBytes',${required})`)};
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT count(*) FROM eb_private.backup_snapshots));`),
    ).toEqual(["running", 1]);
    expect(
      await run(`${save("reply", start(`${backupCapacity}||jsonb_build_object('availableBytes',${required}-1)`))}
      SELECT jsonb_build_object('reply',${saved("reply")},'error',eb_private.fn_job_json('${job}')->'error',
        'snapshots',(SELECT count(*) FROM eb_private.backup_snapshots),'generations',(SELECT count(*) FROM public.backup_generations));`),
    ).toEqual({
      reply: { state: "failed", jobId: job },
      error: { code: "backup_storage", parameters: {}, retryable: false },
      snapshots: 0,
      generations: 0,
    });
  });
  it("admits the current historical-actor codec without creating identity or access", async () => {
    expect(
      await run(`INSERT INTO public.budget_attributions(id,budget_id,source_budget_id,source_actor_id)
        VALUES('${id(8800)}','${budget}','${id(8801)}','${id(8802)}');
      INSERT INTO public.accounts(id,budget_id,name,type,last_modified_by_attribution_id)
        VALUES('${id(8803)}','${budget}','Synthetic restored account','checking','${id(8800)}');
      SELECT ${start()};SELECT jsonb_build_array(
        (SELECT count(*) FROM eb_private.backup_snapshot_rows WHERE entity='attribution'),
        (SELECT payload::jsonb->>'last_modified_by_attribution_id' FROM eb_private.backup_snapshot_rows WHERE entity='account'),
        (SELECT bool_and(eb_private.fn_portable_row_validate(entity,'budget',payload)=payload::jsonb) FROM eb_private.backup_snapshot_rows),
        (SELECT count(*) FROM public.users WHERE id='${id(8802)}'),
        (SELECT count(*) FROM public.budget_access WHERE user_id='${id(8802)}'));`),
    ).toEqual([1, id(8800), true, 0, 0]);
  });
  it.each([
    "stale",
    "future",
    "missing-bucket",
    "public-bucket",
    "small-object-limit",
    "wrong-mime",
  ])(
    "fails visibly before capture for %s capacity/configuration",
    async (scenario) => {
      let setup = "",
        capacity = backupCapacity;
      if (scenario === "stale" || scenario === "future")
        capacity += `||jsonb_build_object('sampledAt',floor(extract(epoch FROM clock_timestamp())*1000)${scenario === "stale" ? "-300000" : "+300000"})`;
      if (scenario === "missing-bucket")
        setup = "DELETE FROM storage.buckets WHERE id='eb-backups';";
      if (scenario === "public-bucket")
        setup = "UPDATE storage.buckets SET public=true WHERE id='eb-backups';";
      if (scenario === "small-object-limit")
        setup =
          "UPDATE storage.buckets SET file_size_limit=4195511 WHERE id='eb-backups';";
      if (scenario === "wrong-mime")
        setup =
          "UPDATE storage.buckets SET allowed_mime_types=ARRAY['image/png'] WHERE id='eb-backups';";
      expect(
        await run(`${setup}SELECT ${start(capacity)};SELECT jsonb_build_array((SELECT error_code FROM public.jobs),
      (SELECT count(*) FROM eb_private.backup_snapshots),(SELECT count(*) FROM public.backup_generations));`),
      ).toEqual(["backup_capacity_unavailable", 0, 0]);
    },
  );
  it("replays an admitted snapshot without another observation or another generation", async () => {
    expect(
      await run(`${save("first", start())}${save("again", start(`${backupCapacity}||'{"sampledAt":1,"availableBytes":0}'::jsonb`))}
      SELECT jsonb_build_array(${saved("first")}=${saved("again")},${next}=${saved("first")},(SELECT count(*) FROM eb_private.backup_snapshots));`),
    ).toEqual([true, true, 1]);
  });
  it("preserves the last completed generation after a later capacity refusal", async () => {
    const second = { jobId: id(90), claimToken: id(91), claimFence: 1 };
    expect(
      await run(`${remember}${completeSnapshotData}${completeSnapshotCatalogs}
      SELECT eb_private.fn_backup_image_prepare('${job}','${token}',1);
      SELECT eb_private.fn_backup_publish('${job}','${token}',1);
      INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
        VALUES('${second.jobId}','${id(1)}','budget','${budget}','backup.generate','capacity-second',0,'running',1,1,'${second.claimToken}',clock_timestamp(),clock_timestamp()+interval '1 minute');
      INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${second.jobId}',1,1);
      SELECT public.fn_backup_job(${json({ ...second, operation: "start" })}||jsonb_build_object('capacity',${backupCapacity}||'{"availableBytes":0}'::jsonb));
      SELECT jsonb_build_array((SELECT generation_id FROM public.backup_current)=${generation},
        (SELECT state FROM public.backup_generations WHERE id=${generation}),
        (SELECT error_code FROM public.jobs WHERE id='${second.jobId}'),(SELECT count(*) FROM eb_private.backup_snapshots));`),
    ).toEqual([true, "published", "backup_storage", 1]);
  });
  it("rejects stale claims and revoked owners before any estimate or capture", async () => {
    for (const [change, state] of [
      ["UPDATE public.jobs SET fence=2;", "lease-lost"],
      [
        "UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 seconds',lease_expires_at=clock_timestamp()-interval '1 second';",
        "lease-lost",
      ],
      [
        `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
        "denied",
      ],
    ])
      expect(
        await run(
          `${change}${save("reply", start())}SELECT jsonb_build_array(${saved("reply")}->>'state',(SELECT count(*) FROM eb_private.backup_snapshots));`,
        ),
      ).toEqual([state, 0]);
  });
  it("keeps serializer/estimate access private and refuses authenticated service admissions", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await run(`SET LOCAL ROLE ${role};
        DO $denied$ BEGIN BEGIN PERFORM 1 FROM eb_private.backup_source_rows;RAISE EXCEPTION 'Read unexpectedly allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
          BEGIN PERFORM eb_private.fn_backup_capacity_required('${budget}');RAISE EXCEPTION 'Estimate unexpectedly allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $denied$;
        RESET ROLE;SELECT to_jsonb(true);`),
      ).toBe(true);
    for (const role of ["anon", "authenticated"])
      expect(
        await run(
          `SET LOCAL ROLE ${role};DO $denied$ BEGIN BEGIN PERFORM ${startBackupJob(claim)};RAISE EXCEPTION 'Admission unexpectedly allowed';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;END $denied$;RESET ROLE;SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
  });
  it("refuses forged observation shapes and unsafe values without changing a job", async () => {
    for (const capacity of [
      null,
      {},
      { availableBytes: "invalid", totalBytes: 1, sampledAt: 1 },
      { availableBytes: 1, totalBytes: {}, sampledAt: 1 },
      { availableBytes: -1, totalBytes: 1, sampledAt: 1 },
      { availableBytes: 2, totalBytes: 1, sampledAt: 1 },
      { availableBytes: 1, totalBytes: 0, sampledAt: 1 },
      { availableBytes: 1, totalBytes: 2, sampledAt: 9007199254740992 },
      { availableBytes: 1, totalBytes: 2, sampledAt: 1, authorized: true },
    ])
      expect(
        await run(`${refuse(`PERFORM ${start(json(capacity))}`, "22023", "EB_INVALID_INPUT")}
        SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT count(*) FROM eb_private.backup_snapshots));`),
      ).toEqual(["running", 0]);
  });
});
