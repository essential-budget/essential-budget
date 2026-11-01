import { readFileSync } from "node:fs";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireBackupDiscard } from "../../packages/core/src/backup-discard.js";
import { backupCaptureResultSchema } from "../../packages/core/src/backup-worker.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  imageSeed,
  completeSnapshotData,
  refuse,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const denied = (statement: string) =>
  `DO $assert$ BEGIN BEGIN ${statement};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege refusal';END $assert$;`;
const command = (generationId: string, limitRows = 256) =>
  `public.fn_backup_discard(${json({ generationId, limitRows })})`;
describe("bounded discard of terminal unpublished backup work", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const worker = (operation: string) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_worker(${json({ ...claim, operation })});COMMIT;`,
    );
  const capture = async () => {
    const result = backupCaptureResultSchema.parse(await worker("capture"));
    if (result.state !== "snapshot-ready")
      throw new Error("Synthetic capture failed");
    return result;
  };
  const terminate = (state: "failed" | "cancelled" = "failed") =>
    sql(
      `UPDATE public.jobs SET state='${state}',finished_at=clock_timestamp(),lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,cancel_requested_at=${state === "cancelled" ? "clock_timestamp()" : "NULL"},version=version+1 WHERE id='${job}';UPDATE public.job_attempts SET outcome='${state === "failed" ? "permanent-error" : "cancelled"}',finished_at=clock_timestamp() WHERE job_id='${job}';`,
    );
  const discard = async (generationId: string, limitRows = 256) =>
    requireBackupDiscard(
      { generationId, limitRows },
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${command(generationId, limitRows)};COMMIT;`,
      ),
    );
  const prepared = async () => {
    const result = await capture();
    await sql(completeSnapshotData);
    const catalog = catalogResultSchema.parse(await worker("catalog-prepare"));
    if (catalog.state !== "catalog-prepared")
      throw new Error("Synthetic prepared catalog missing");
    await terminate();
    return { ...result, catalog };
  };
  const state = () =>
    value(
      `SELECT jsonb_build_object('generations',(SELECT count(*) FROM public.backup_generations),'rows',(SELECT count(*) FROM eb_private.backup_snapshot_rows),'parts',(SELECT count(*) FROM eb_private.backup_upload_parts),'catalogs',(SELECT count(*) FROM eb_private.backup_catalog_objects),'pins',(SELECT count(*) FROM public.object_pins),'files',(SELECT count(*) FROM public.file_objects),'markers',(SELECT count(*) FROM eb_private.backup_retirements),'completed',(SELECT count(*) FROM eb_private.backup_retirements WHERE completed_at IS NOT NULL),'cleanup',(SELECT count(*) FROM eb_private.backup_object_cleanup),'jobs',(SELECT count(*) FROM public.jobs));`,
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  beforeEach(async () => {
    await sql(
      seed +
        imageSeed +
        `UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';`,
    );
  });
  afterEach(async () => {
    await sql(
      `DELETE FROM eb_private.backup_downloads;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM eb_private.backup_retirements;DELETE FROM eb_private.backup_object_cleanup;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("refuses missing, running, expired, queued, retrying, uncertain and succeeded producers before any marker", async () => {
    expect(await discard(id(900))).toEqual({ state: "discard-unavailable" });
    const { generationId } = await capture();
    const before = await state();
    expect(await discard(generationId)).toEqual({ state: "discard-blocked" });
    for (const next of ["queued", "retry-wait", "uncertain", "succeeded"])
      expect(
        await value(
          `BEGIN;UPDATE public.jobs SET state='${next}',lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,finished_at=${next === "succeeded" ? "clock_timestamp()" : "NULL"};SET LOCAL ROLE service_role;SELECT ${command(generationId)};ROLLBACK;`,
        ),
      ).toEqual({ state: "discard-blocked" });
    expect(
      await value(
        `BEGIN;UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';SET LOCAL ROLE service_role;SELECT ${command(generationId)};ROLLBACK;`,
      ),
    ).toEqual({ state: "discard-blocked" });
    expect(await state()).toEqual(before);
  });
  it("drains each bounded phase, retains opaque cleanup identities and the live image, and replays completion", async () => {
    const { generationId, rowCount } = await prepared();
    expect(rowCount).toBe(3);
    const phases: string[] = [];
    for (let n = 0; n < 10; n++) {
      const result = await discard(generationId, 1);
      if (result.state === "generation-unlinked") break;
      expect(result.state).toBe("discard-progress");
      if (result.state !== "discard-progress")
        throw new Error("Expected bounded progress");
      expect(result.removedCount).toBe(1);
      phases.push(result.phase);
    }
    expect(phases).toEqual([
      "staging",
      "staging",
      "staging",
      "data",
      "data",
      "data",
      "catalogs",
      "pins",
    ]);
    expect(await state()).toEqual({
      generations: 0,
      rows: 0,
      parts: 0,
      catalogs: 0,
      pins: 0,
      files: 1,
      markers: 1,
      completed: 1,
      cleanup: 4,
      jobs: 1,
    });
    expect(await discard(generationId)).toEqual({
      state: "generation-unlinked",
      generationId,
    });
    expect(
      await value(
        `SELECT to_jsonb(bool_and(absence_observed_at IS NULL)) FROM eb_private.backup_object_cleanup;`,
      ),
    ).toBe(true);
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_retire(${json({ generationId, limitRows: 1 })});COMMIT;`,
      ),
    ).toEqual({ state: "generation-unlinked", generationId });
  });
  it("reclaims cancelled staging without requiring a recovery publication or current ownership", async () => {
    const { generationId } = await capture();
    await terminate("cancelled");
    await sql(
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
    try {
      expect(await discard(generationId)).toMatchObject({
        state: "discard-progress",
        phase: "staging",
        removedCount: 3,
      });
      expect(await discard(generationId)).toMatchObject({
        state: "discard-progress",
        phase: "pins",
        removedCount: 1,
      });
      expect(await discard(generationId)).toEqual({
        state: "generation-unlinked",
        generationId,
      });
    } finally {
      await sql(
        `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(1)}','owner');`,
      );
    }
  });
  it("bounds staging deletion at 256 independently of snapshot size", async () => {
    await sql(
      `INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic discard '||n,n,'checking' FROM generate_series(1,300) n;`,
    );
    const { generationId, rowCount } = await capture();
    expect(rowCount).toBe(303);
    await terminate();
    expect(await discard(generationId)).toMatchObject({
      state: "discard-progress",
      phase: "staging",
      removedCount: 256,
    });
    expect(await state()).toMatchObject({
      rows: 47,
      generations: 1,
      markers: 1,
      cleanup: 0,
    });
    expect(await discard(generationId)).toMatchObject({
      phase: "staging",
      removedCount: 47,
    });
  });
  it("protects current pointers, descendants, held downloads and registered object identities", async () => {
    const { generationId, catalog } = await prepared();
    const before = await state();
    for (const change of [
      `INSERT INTO public.backup_current(scope,scope_id,generation_id) VALUES('budget','${budget}','${generationId}');`,
      `INSERT INTO public.backup_generations(owner_user_id,budget_id,scope,parent_id,kind,format_version,schema_checksum,key_fingerprint) SELECT owner_user_id,budget_id,scope,id,'incremental',format_version,schema_checksum,key_fingerprint FROM public.backup_generations WHERE id='${generationId}';`,
      `INSERT INTO eb_private.backup_downloads(actor_id,request_id,budget_id,generation_id,held_generation_id,expires_at) VALUES('${id(1)}','${id(901)}','${budget}','${generationId}','${generationId}',clock_timestamp()+interval '1 minute');`,
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at) VALUES('${catalog.id}','${budget}','archive-part','confirmed','application/octet-stream',repeat('b',64),201,clock_timestamp());`,
    ])
      expect(
        await value(
          `BEGIN;${change}SET LOCAL ROLE service_role;SELECT ${command(generationId)};ROLLBACK;`,
        ),
      ).toEqual({ state: "discard-blocked" });
    expect(await state()).toEqual(before);
  });
  for (const [table, earlier] of [
    ["eb_private.backup_snapshot_rows", 0],
    ["eb_private.backup_upload_parts", 1],
    ["eb_private.backup_catalog_objects", 2],
    ["public.object_pins", 3],
    ["public.backup_generations", 4],
  ] as const)
    it(`rolls back ${table} removal and cleanup enrollment on persistence failure`, async () => {
      const { generationId } = await prepared();
      for (let n = 0; n < earlier; n++)
        expect((await discard(generationId)).state).toBe("discard-progress");
      const before = await state();
      await sql(
        `BEGIN;CREATE FUNCTION public.synthetic_discard_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Synthetic persistence failure' USING ERRCODE='23514';END$$;CREATE TRIGGER synthetic_discard_failure BEFORE DELETE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION public.synthetic_discard_failure();SET LOCAL ROLE service_role;${refuse(`PERFORM ${command(generationId)}`, "23514", "Synthetic persistence failure")}ROLLBACK;`,
      );
      expect(await state()).toEqual(before);
      expect((await discard(generationId)).state).toBe(
        earlier === 4 ? "generation-unlinked" : "discard-progress",
      );
    });
  it("keeps discard and the shared unlink primitive unavailable to browsers and strictly validates service requests", async () => {
    const { generationId } = await prepared();
    const before = await state();
    for (const role of ["anon", "authenticated"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};${denied(`PERFORM ${command(generationId)}`)}ROLLBACK;`,
      );
    await sql(
      `BEGIN;SET LOCAL ROLE service_role;${denied(`PERFORM eb_private.fn_backup_unlink_batch('${generationId}',1)`)}ROLLBACK;`,
    );
    for (const input of [
      null,
      {},
      { generationId, limitRows: 0 },
      { generationId, limitRows: 257 },
      { generationId, limitRows: 1.5 },
      { generationId, limitRows: 1, actorId: id(1) },
    ])
      await sql(
        `BEGIN;SET LOCAL ROLE service_role;${refuse(`PERFORM public.fn_backup_discard(${json(input)})`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
    expect(await state()).toEqual(before);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes duplicate discard batches at ${isolation} without double deletion`, async () => {
      const { generationId } = await prepared();
      const call = `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.discard.race',${command(generationId, 1)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.discard.race','"retry"',true);END $race$;SELECT current_setting('synthetic.discard.race')`;
      const results = await synchronizedSql(database, isolation, [
        { prepare: "", run: call },
        { prepare: "", run: call },
      ]);
      for (const result of results) {
        const parsed: unknown = JSON.parse(result);
        const committed =
          parsed === "retry"
            ? await discard(generationId, 1)
            : requireBackupDiscard({ generationId, limitRows: 1 }, parsed);
        expect(committed).toMatchObject({
          state: "discard-progress",
          phase: "staging",
          removedCount: 1,
        });
      }
      expect(await state()).toMatchObject({
        rows: 1,
        markers: 1,
        cleanup: 0,
        generations: 1,
      });
    });
});
