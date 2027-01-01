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
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  refuse,
} from "./backup-snapshot-fixture.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import { backupMaintenanceResultSchema } from "../../packages/core/src/backup-maintenance.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const request = (generationId: string, limitRows = 1) =>
  `public.fn_backup_maintenance(${json({ operation: "purge-snapshot", generationId, limitRows })})`;
const protectedState = `jsonb_build_object('headers',(SELECT jsonb_agg(to_jsonb(s) ORDER BY generation_id) FROM eb_private.backup_snapshots s),'generations',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.backup_generations g),'parts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM eb_private.backup_upload_parts p),'catalogs',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eb_private.backup_catalog_objects c),'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY object_id) FROM public.object_pins p),'current',(SELECT jsonb_agg(to_jsonb(c) ORDER BY scope,scope_id) FROM public.backup_current c),'publication',(SELECT jsonb_agg(to_jsonb(p) ORDER BY generation_id) FROM eb_private.backup_publications p))`;
describe("bounded plaintext cleanup after verified publication", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const worker = (
    operation: string,
    input: Record<string, unknown> = {},
    lease = claim,
  ) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_worker(${json({ ...lease, operation, ...input })});COMMIT;`,
    );
  const purge = (generationId: string, limitRows = 1) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT ${request(generationId, limitRows)};COMMIT;`,
    );
  const ready = async (lease = claim) => {
    await worker("capture", {}, lease);
    await sql(
      completeSnapshotData
        .replaceAll(job, lease.jobId)
        .replaceAll(token, lease.claimToken),
    );
    for (let n = 0; n < 5; n++) {
      const work = catalogResultSchema.parse(
        await worker("catalog-prepare", {}, lease),
      );
      if (work.state === "catalog-complete") {
        await worker("image-prepare", {}, lease);
        expect(await worker("publish", {}, lease)).toMatchObject({
          state: "generation-published",
        });
        return work.generationId;
      }
      if (work.state !== "catalog-prepared")
        throw new Error("Expected synthetic catalog work");
      const fields = {
        objectId: work.id,
        ciphertextBytes:
          184 +
          work.plaintextBytes +
          16 * Math.ceil(work.plaintextBytes / 65536),
        ciphertextSha256: "b".repeat(64),
      };
      await worker("catalog-reserve", fields, lease);
      await worker("catalog-verify", fields, lease);
    }
    throw new Error("Synthetic publication bound exceeded");
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  beforeEach(async () => {
    await sql(
      `${seed}UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';`,
    );
  });
  afterEach(async () => {
    await sql(
      `DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("refuses missing, pending, unverified and unreceipted generations without deleting plaintext", async () => {
    expect(await purge(id(99))).toEqual({ state: "unavailable" });
    const capture = z
      .object({ generationId: z.uuid() })
      .parse(await worker("capture"));
    expect(await purge(capture.generationId)).toEqual({ state: "unavailable" });
    const generationId = await ready();
    for (const change of [
      "ALTER TABLE public.backup_generations DROP CONSTRAINT ck_backup_generations_verification;UPDATE public.backup_generations SET verified_at=NULL;",
      "ALTER TABLE public.backup_generations DROP CONSTRAINT ck_backup_generations_publication;UPDATE public.backup_generations SET published_at=NULL;",
      "DELETE FROM eb_private.backup_publications;",
    ]) {
      expect(
        await value(
          `BEGIN;${change}SET LOCAL ROLE service_role;SELECT set_config('synthetic.purge.reply',${request(generationId)}::text,true);RESET ROLE;SELECT jsonb_build_object('reply',current_setting('synthetic.purge.reply')::jsonb,'rows',(SELECT count(*) FROM eb_private.backup_snapshot_rows),'progress',(SELECT count(*) FROM eb_private.backup_snapshot_purges));ROLLBACK;`,
        ),
      ).toEqual({ reply: { state: "unavailable" }, rows: 2, progress: 0 });
    }
  });
  it("removes one bounded page at a time, preserves recovery content and replays completion without rewriting progress", async () => {
    const generationId = await ready();
    const before = await value(`SELECT ${protectedState};`);
    expect(await purge(generationId)).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 1,
      purgedRows: 1,
      rowCount: 2,
      complete: false,
    });
    expect(
      await value(
        "SELECT to_jsonb(min(ordinal)) FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(2);
    expect(await purge(generationId)).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 1,
      purgedRows: 2,
      rowCount: 2,
      complete: true,
    });
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    expect(
      await value(`BEGIN;
   CREATE FUNCTION eb_private.synthetic_refuse_purge_write() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'Unexpected completion rewrite';END $trigger$;
   CREATE TRIGGER synthetic_refuse_purge_write BEFORE UPDATE ON eb_private.backup_snapshot_purges FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_refuse_purge_write();
   SET LOCAL ROLE service_role;SELECT ${request(generationId)};ROLLBACK;`),
    ).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 0,
      purgedRows: 2,
      rowCount: 2,
      complete: true,
    });
    expect(await worker("publish")).toMatchObject({
      state: "generation-published",
      generationId,
    });
  });
  it("preserves both current and previous recovery sets while purging either staging source", async () => {
    const previous = await ready();
    const nextClaim = { jobId: id(85), claimToken: id(86), claimFence: 1 };
    await sql(
      `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${nextClaim.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-next-maintenance',input_revision,'running',1,1,'${nextClaim.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${nextClaim.jobId}',1,1);SELECT pg_sleep(0.01);`,
    );
    const current = await ready(nextClaim);
    const before = await value(`SELECT ${protectedState};`);
    for (const generationId of [previous, current])
      expect(await purge(generationId, 256)).toEqual({
        state: "snapshot-purged",
        generationId,
        deletedRows: 2,
        purgedRows: 2,
        rowCount: 2,
        complete: true,
      });
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    expect(await worker("publish")).toMatchObject({
      state: "generation-published",
      generationId: previous,
    });
    expect(await worker("publish", {}, nextClaim)).toMatchObject({
      state: "generation-published",
      generationId: current,
      previousGenerationId: previous,
    });
    expect(
      await value("SELECT to_jsonb(generation_id) FROM public.backup_current;"),
    ).toBe(current);
  });
  it("enforces the 256-row operational page bound on a larger captured budget", async () => {
    await sql(
      `INSERT INTO public.accounts(id,budget_id,name,balance,type,last_modified_by) SELECT gen_random_uuid(),'${budget}','Synthetic account '||n,0,'checking','${id(1)}' FROM generate_series(1,257) n;`,
    );
    const generationId = await ready();
    expect(await purge(generationId, 256)).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 256,
      purgedRows: 256,
      rowCount: 259,
      complete: false,
    });
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(3);
    expect(await purge(generationId, 256)).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 3,
      purgedRows: 259,
      rowCount: 259,
      complete: true,
    });
    expect(await value("SELECT count(*)::integer FROM public.accounts;")).toBe(
      257,
    );
  });
  it("allows service housekeeping after original ownership, job and current-pointer changes", async () => {
    const generationId = await ready();
    await sql(
      `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 seconds',lease_expires_at=clock_timestamp()-interval '1 second',cancel_requested_at=clock_timestamp();DELETE FROM public.backup_current;UPDATE public.backup_generations SET state='retired';`,
    );
    const before = await value(`SELECT ${protectedState};`);
    expect(await purge(generationId, 2)).toEqual({
      state: "snapshot-purged",
      generationId,
      deletedRows: 2,
      purgedRows: 2,
      rowCount: 2,
      complete: true,
    });
    expect(await value(`SELECT ${protectedState};`)).toEqual(before);
  });
  it("rejects browser calls, direct private access and malformed service requests", async () => {
    const generationId = await ready();
    for (const role of ["anon", "authenticated"]) {
      await expect(
        sql(`SET ROLE ${role};SELECT ${request(generationId)};`),
      ).rejects.toThrow();
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const statement of [
        "SELECT * FROM eb_private.backup_snapshot_purges",
        `SELECT eb_private.fn_backup_snapshot_purge('${generationId}',1)`,
        `INSERT INTO eb_private.backup_snapshot_purges(generation_id) VALUES('${generationId}')`,
      ])
        await expect(sql(`SET ROLE ${role};${statement};`)).rejects.toThrow();
    }
    const valid = { operation: "purge-snapshot", generationId, limitRows: 1 };
    for (const input of [
      null,
      {},
      { ...valid, generationId: "bad" },
      { ...valid, operation: "delete-generation" },
      { ...valid, limitRows: 0 },
      { ...valid, limitRows: 257 },
      { ...valid, limitRows: 1.5 },
      { ...valid, limitRows: "1" },
      { ...valid, limitRows: 1e20 },
      { ...valid, actorId: id(1) },
    ])
      await sql(
        `SET ROLE service_role;${refuse(`PERFORM public.fn_backup_maintenance(${json(input)})`, "22023", "EB_INVALID_INPUT")}`,
      );
    for (const parameters of [
      `NULL,1`,
      `'${generationId}',NULL`,
      `'${generationId}',0`,
      `'${generationId}',257`,
    ])
      await sql(
        refuse(
          `PERFORM eb_private.fn_backup_snapshot_purge(${parameters})`,
          "22023",
          "EB_INVALID_INPUT",
        ),
      );
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(2);
  });
  it("rolls back row deletion if progress persistence fails", async () => {
    const generationId = await ready();
    expect(
      await value(`BEGIN;
   CREATE FUNCTION eb_private.synthetic_refuse_purge_progress() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'SYNTHETIC_PROGRESS_FAILURE' USING ERRCODE='P0001';END $trigger$;
   CREATE TRIGGER synthetic_refuse_purge_progress BEFORE UPDATE ON eb_private.backup_snapshot_purges FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_refuse_purge_progress();
   SET LOCAL ROLE service_role;${refuse(`PERFORM ${request(generationId)}`, "P0001", "SYNTHETIC_PROGRESS_FAILURE")}RESET ROLE;
   SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_snapshot_rows),(SELECT count(*) FROM eb_private.backup_snapshot_purges));ROLLBACK;`),
    ).toEqual([2, 0]);
  });
  it("refuses corrupt cumulative counts and missing source rows without partial deletion", async () => {
    const generationId = await ready();
    for (const change of [
      `INSERT INTO eb_private.backup_snapshot_purges VALUES('${generationId}',3,false);`,
      `INSERT INTO eb_private.backup_snapshot_purges VALUES('${generationId}',1,true);`,
      `INSERT INTO eb_private.backup_snapshot_purges VALUES('${generationId}',2,false);`,
      `DELETE FROM eb_private.backup_snapshot_rows WHERE ordinal=1;`,
    ]) {
      expect(
        await value(
          `BEGIN;${change}SELECT set_config('synthetic.purge.before',(SELECT jsonb_agg(to_jsonb(r)) FROM eb_private.backup_snapshot_rows r)::text,true);SET LOCAL ROLE service_role;${refuse(`PERFORM ${request(generationId, 256)}`, "55000", "EB_BACKUP_CURSOR_CONFLICT")}RESET ROLE;SELECT to_jsonb(current_setting('synthetic.purge.before')::jsonb=(SELECT jsonb_agg(to_jsonb(r)) FROM eb_private.backup_snapshot_rows r));ROLLBACK;`,
        ),
      ).toBe(true);
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes overlapping cleanup at ${isolation} without double-counting`, async () => {
      const generationId = await ready();
      const before = await value(`SELECT ${protectedState};`);
      const outputs = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.purge.race',${request(generationId)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.purge.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.purge.race')`,
        })),
      );
      const results = outputs.map((output) =>
        z
          .union([
            backupMaintenanceResultSchema,
            z.strictObject({ state: z.literal("retry") }),
          ])
          .parse(JSON.parse(output)),
      );
      expect(results.some((result) => result.state === "snapshot-purged")).toBe(
        true,
      );
      const done = backupMaintenanceResultSchema.parse(
        await purge(generationId, 256),
      );
      expect(done).toMatchObject({
        state: "snapshot-purged",
        purgedRows: 2,
        rowCount: 2,
        complete: true,
      });
      expect(
        await value(
          "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
        ),
      ).toBe(0);
      expect(await value(`SELECT ${protectedState};`)).toEqual(before);
    });
});
