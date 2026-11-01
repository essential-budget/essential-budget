import {
  backupRetirementResultSchema,
  requireBackupRetirement,
} from "../../packages/core/src/backup-retirement.js";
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
import { fixture, id, json, budget, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  refuse,
  imageSeed,
} from "./backup-snapshot-fixture.js";
import { backupImageResultSchema } from "../../packages/core/src/backup-image-work.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import { requireBackupDownloadLease } from "../../packages/core/src/backup-download-lease.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const begin = (generationId: string, requestId = id(90)) => ({
  operation: "begin",
  requestId,
  budgetId: budget,
  generationId,
});
const command = (input: unknown) => `public.fn_backup_download(${json(input)})`;
const denied = (statement: string) =>
  `DO $assert$ BEGIN BEGIN EXECUTE '${statement.replaceAll("'", "''")}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege refusal';END $assert$;`;
const expiry = (limitRows = 256) =>
  `public.fn_backup_download_expire(${json({ limitRows })})`;
describe("bounded retirement preserving current, prior and active download recovery", () => {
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
  const download = async (input: unknown, actor = 1) =>
    requireBackupDownloadLease(
      input,
      await value(`BEGIN;${claims(actor)}SELECT ${command(input)};COMMIT;`),
    );
  const open = async (generationId: string, requestId = id(90), actor = 1) => {
    const result = await download(begin(generationId, requestId), actor);
    if (result.state !== "download-ready")
      throw new Error("Expected available recovery generation");
    return result;
  };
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
        for (let image = 0; image < 3; image++) {
          const prepared = backupImageResultSchema.parse(
            await worker("image-prepare", {}, lease),
          );
          if (prepared.state === "images-complete") break;
          if (prepared.state !== "image-ready")
            throw new Error("Expected synthetic image work");
          await worker(
            "image-verify",
            {
              objectId: prepared.objectId,
              position: prepared.position,
              metadata: prepared.metadata,
            },
            lease,
          );
        }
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
      `DELETE FROM public.object_pins WHERE kind='download';DELETE FROM eb_private.backup_downloads;DELETE FROM eb_private.backup_retirements;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM eb_private.backup_object_cleanup;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  const retireCommand = (generationId: string, limitRows = 256) =>
    `public.fn_backup_retire(${json({ generationId, limitRows })})`;
  const retire = async (generationId: string, limitRows = 256) =>
    requireBackupRetirement(
      { generationId, limitRows },
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${retireCommand(generationId, limitRows)};COMMIT;`,
      ),
    );
  const prepareSet = async (images = true, purgeOld = true) => {
    if (images) await sql(imageSeed);
    const oldest = await ready();
    const newer: string[] = [];
    for (const n of [130, 132]) {
      const lease = { jobId: id(n), claimToken: id(n + 1), claimFence: 1 };
      await sql(
        `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${lease.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-retirement-${n}',input_revision,'running',1,1,'${lease.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${lease.jobId}',1,1);`,
      );
      newer.push(await ready(lease));
    }
    expect(
      await value(
        `SELECT to_jsonb(eb_private.fn_job_settle('${job}','${token}',1,'succeeded',NULL,false));`,
      ),
    ).toBe(true);
    if (purgeOld)
      expect(
        await value(
          `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_maintenance(${json({ operation: "purge-snapshot", generationId: oldest, limitRows: 256 })});COMMIT;`,
        ),
      ).toMatchObject({ state: "snapshot-purged", complete: true });
    const root = z
      .string()
      .uuid()
      .parse(
        await value(
          `SELECT to_jsonb(manifest_object_id) FROM public.backup_generations WHERE id='${oldest}';`,
        ),
      );
    return { oldest, root, newer };
  };
  const preserved = async (oldest: string, root: string) =>
    value(
      `SELECT jsonb_build_object('generations',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.backup_generations g WHERE id<>'${oldest}'),'headers',(SELECT jsonb_agg(to_jsonb(h) ORDER BY generation_id) FROM eb_private.backup_snapshots h WHERE generation_id<>'${oldest}'),'parts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM eb_private.backup_upload_parts p WHERE generation_id<>'${oldest}'),'catalogs',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eb_private.backup_catalog_objects c WHERE generation_id<>'${oldest}'),'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.object_pins p WHERE generation_id IS DISTINCT FROM '${oldest}'::uuid),'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f WHERE id<>'${root}'),'current',(SELECT jsonb_agg(to_jsonb(c)) FROM public.backup_current c),'live',(SELECT jsonb_agg(to_jsonb(b)) FROM public.budgets b));`,
    );
  const drain = async (generationId: string, limitRows = 256) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      const result = await retire(generationId, limitRows);
      if (result.state === "generation-unlinked") return result;
      if (result.state !== "retirement-progress")
        throw new Error("Expected bounded retirement progress");
    }
    throw new Error("Retirement test work bound exceeded");
  };
  it("refuses missing, pending, current and previous generations and requires staging cleanup before any marker", async () => {
    expect(await retire(id(99))).toEqual({ state: "retirement-unavailable" });
    const captured = z
      .object({ generationId: z.uuid() })
      .parse(await worker("capture"));
    expect(await retire(captured.generationId)).toEqual({
      state: "retirement-blocked",
    });
    const { oldest, newer } = await prepareSet(false, false);
    for (const generationId of newer)
      expect(await retire(generationId)).toEqual({
        state: "retirement-blocked",
      });
    expect(await retire(oldest)).toEqual({ state: "staging-required" });
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_retirements;",
      ),
    ).toBe(0);
  });
  it("retains publication replay state while the producing job remains unsettled", async () => {
    const { oldest } = await prepareSet();
    for (const state of ["queued", "retry-wait", "uncertain", "running"]) {
      const lease =
        state === "running"
          ? `lease_token='${token}',heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute'`
          : "lease_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL";
      expect(
        await value(
          `BEGIN;UPDATE public.jobs SET state='${state}',finished_at=NULL,${lease} WHERE id='${job}';SET LOCAL ROLE service_role;SELECT set_config('synthetic.retire.result',${retireCommand(oldest)}::text,true);RESET ROLE;SELECT jsonb_build_object('result',current_setting('synthetic.retire.result')::jsonb,'markers',(SELECT count(*) FROM eb_private.backup_retirements),'publication',(SELECT count(*) FROM eb_private.backup_publications WHERE generation_id='${oldest}'));ROLLBACK;`,
        ),
      ).toEqual({
        result: { state: "retirement-blocked" },
        markers: 0,
        publication: 1,
      });
    }
  });
  it("unlinks in bounded phases, retains cleanup identities, closes new downloads and preserves two good recovery sets", async () => {
    const { oldest, root, newer } = await prepareSet();
    const before = await preserved(oldest, root);
    for (const [phase, removedCount] of [
      ["data", 3],
      ["catalogs", 1],
      ["pins", 1],
    ] as const) {
      expect(await retire(oldest)).toEqual({
        state: "retirement-progress",
        generationId: oldest,
        phase,
        removedCount,
      });
      expect(await download(begin(oldest))).toEqual({
        state: "download-unavailable",
      });
    }
    expect(await retire(oldest)).toEqual({
      state: "generation-unlinked",
      generationId: oldest,
    });
    expect(await retire(oldest)).toEqual({
      state: "generation-unlinked",
      generationId: oldest,
    });
    expect(
      await value(
        `SELECT jsonb_build_object('generation',(SELECT count(*) FROM public.backup_generations WHERE id='${oldest}'),'header',(SELECT count(*) FROM eb_private.backup_snapshots WHERE generation_id='${oldest}'),'root',(SELECT count(*) FROM public.file_objects WHERE id='${root}'),'cleanup',(SELECT count(*) FROM eb_private.backup_object_cleanup WHERE generation_id='${oldest}'),'completed',(SELECT completed_at IS NOT NULL FROM eb_private.backup_retirements WHERE generation_id='${oldest}'));`,
      ),
    ).toEqual({
      generation: 0,
      header: 0,
      root: 0,
      cleanup: 5,
      completed: true,
    });
    expect(await preserved(oldest, root)).toEqual(before);
    for (const [n, generationId] of newer.entries())
      expect((await open(generationId, id(140 + n))).state).toBe(
        "download-ready",
      );
    expect(
      await value(
        `SELECT to_jsonb(bool_and(eb_private.fn_backup_cleanup_allowed(generation_id,object_id))) FROM eb_private.backup_object_cleanup WHERE generation_id='${oldest}';`,
      ),
    ).toBe(true);
  });
  it("protects a held generation through expiry until bounded release and permits housekeeping after actor revocation", async () => {
    const { oldest, root } = await prepareSet();
    const before = await preserved(oldest, root);
    const held = await open(oldest);
    expect(await retire(oldest)).toEqual({ state: "retirement-blocked" });
    await sql(
      `UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 minute';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;`,
    );
    expect(await retire(oldest)).toEqual({ state: "retirement-blocked" });
    expect(
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${expiry(1)};COMMIT;`,
      ),
    ).toEqual({ state: "downloads-expired", releasedCount: 1 });
    await sql(
      `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}' AND budget_id='${budget}';UPDATE public.jobs SET cancel_requested_at=clock_timestamp();`,
    );
    expect(await drain(oldest)).toEqual({
      state: "generation-unlinked",
      generationId: oldest,
    });
    expect(
      await download({ operation: "release", downloadId: held.downloadId }),
    ).toMatchObject({ state: "download-ended" });
    expect(
      await value(
        `SELECT count(*)::integer FROM public.object_pins WHERE kind='backup';`,
      ),
    ).toBe(2);
    expect(await preserved(oldest, root)).toEqual(before);
  });
  it("keeps an unexpected shared root and incremental descendant from retirement", async () => {
    const { oldest, newer } = await prepareSet();
    const next = z.string().uuid().parse(newer[0]);
    for (const change of [
      `UPDATE public.backup_generations SET manifest_object_id=(SELECT manifest_object_id FROM public.backup_generations WHERE id='${oldest}') WHERE id='${next}';`,
      `INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,parent_id,kind,state,format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at) SELECT '${id(150)}',owner_user_id,budget_id,scope,'${oldest}','incremental','published',format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at FROM public.backup_generations WHERE id='${next}';`,
    ])
      expect(
        await value(
          `BEGIN;${change}SET LOCAL ROLE service_role;SELECT ${retireCommand(oldest)};ROLLBACK;`,
        ),
      ).toEqual({ state: "retirement-blocked" });
  });
  it("fails closed for missing or corrupt current and prior publication evidence", async () => {
    const { oldest, newer } = await prepareSet();
    const prior = z.string().uuid().parse(newer[0]),
      current = z.string().uuid().parse(newer[1]);
    for (const change of [
      "DELETE FROM public.backup_current;",
      `DELETE FROM eb_private.backup_publications WHERE generation_id='${current}';`,
      `UPDATE eb_private.backup_publications SET previous_generation_id=NULL WHERE generation_id='${current}';`,
      `DELETE FROM eb_private.backup_publications WHERE generation_id='${prior}';`,
      `UPDATE public.backup_generations SET manifest_sha256=repeat('c',64) WHERE id='${prior}';`,
      `UPDATE public.backup_generations SET manifest_sha256=repeat('c',64) WHERE id='${current}';`,
    ])
      expect(
        await value(
          `BEGIN;${change}SET LOCAL ROLE service_role;SELECT set_config('synthetic.retire.result',${retireCommand(oldest)}::text,true);RESET ROLE;SELECT jsonb_build_object('result',current_setting('synthetic.retire.result')::jsonb,'markers',(SELECT count(*) FROM eb_private.backup_retirements));ROLLBACK;`,
        ),
      ).toEqual({ result: { state: "retirement-blocked" }, markers: 0 });
  });
  it("limits data and catalog removal to 256 with existing abandoned tombstones", async () => {
    const { oldest, root } = await prepareSet();
    const before = await preserved(oldest, root);
    await sql(`INSERT INTO eb_private.backup_upload_parts(id,generation_id,position,descriptor,state) SELECT new_id,'${oldest}',p.position,jsonb_set(p.descriptor,'{id}',to_jsonb(new_id)),'abandoned' FROM (SELECT * FROM eb_private.backup_upload_parts WHERE generation_id='${oldest}' LIMIT 1) p CROSS JOIN (SELECT gen_random_uuid() AS new_id FROM generate_series(1,257)) q;
  INSERT INTO eb_private.backup_catalog_objects(id,generation_id,position,state,plaintext_bytes,plaintext_sha256,ciphertext_bytes,ciphertext_sha256) SELECT gen_random_uuid(),'${oldest}',1,'abandoned',plaintext_bytes,plaintext_sha256,ciphertext_bytes,ciphertext_sha256 FROM eb_private.backup_catalog_objects CROSS JOIN generate_series(1,257) WHERE id='${root}';`);
    expect(await retire(oldest)).toEqual({
      state: "retirement-progress",
      generationId: oldest,
      phase: "data",
      removedCount: 256,
    });
    expect(
      await value(
        `SELECT count(*)::integer FROM eb_private.backup_upload_parts WHERE generation_id='${oldest}';`,
      ),
    ).toBe(4);
    expect(await retire(oldest)).toMatchObject({
      phase: "data",
      removedCount: 4,
    });
    expect(await retire(oldest)).toMatchObject({
      phase: "catalogs",
      removedCount: 256,
    });
    expect(await retire(oldest)).toMatchObject({
      phase: "catalogs",
      removedCount: 2,
    });
    await drain(oldest);
    expect(await preserved(oldest, root)).toEqual(before);
    expect(
      await value(
        `SELECT count(*)::integer FROM eb_private.backup_object_cleanup WHERE generation_id='${oldest}';`,
      ),
    ).toBe(519);
  });
  it("limits generation-pin release while retaining image objects and other generations' pins", async () => {
    const { oldest, root } = await prepareSet(false);
    await sql(
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) SELECT gen_random_uuid(),'${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp() FROM generate_series(1,257);INSERT INTO public.object_pins(object_id,kind,generation_id) SELECT id,'backup','${oldest}' FROM public.file_objects WHERE kind='image';`,
    );
    const before = await preserved(oldest, root);
    expect(await retire(oldest)).toMatchObject({ phase: "data" });
    expect(await retire(oldest)).toMatchObject({ phase: "catalogs" });
    expect(await retire(oldest)).toEqual({
      state: "retirement-progress",
      generationId: oldest,
      phase: "pins",
      removedCount: 256,
    });
    expect(
      await value(
        `SELECT count(*)::integer FROM public.object_pins WHERE generation_id='${oldest}';`,
      ),
    ).toBe(1);
    expect(await retire(oldest)).toMatchObject({
      phase: "pins",
      removedCount: 1,
    });
    await drain(oldest);
    expect(
      await value(
        "SELECT count(*)::integer FROM public.file_objects WHERE kind='image';",
      ),
    ).toBe(257);
    expect(await preserved(oldest, root)).toEqual(before);
  });
  it("rolls back marker, state transition and object deletion on progress persistence failure", async () => {
    const { oldest } = await prepareSet();
    for (const table of ["backup_retirements", "backup_object_cleanup"]) {
      expect(
        await value(`BEGIN;
    CREATE FUNCTION eb_private.synthetic_retire_failure() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'SYNTHETIC_RETIRE_FAILURE' USING ERRCODE='P0001';END $trigger$;
    CREATE TRIGGER synthetic_retire_failure BEFORE INSERT ON eb_private.${table} FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_retire_failure();
    SET LOCAL ROLE service_role;${refuse(`PERFORM ${retireCommand(oldest)}`, "P0001", "SYNTHETIC_RETIRE_FAILURE")}RESET ROLE;
    SELECT jsonb_build_object('markers',(SELECT count(*) FROM eb_private.backup_retirements),'state',(SELECT state FROM public.backup_generations WHERE id='${oldest}'),'parts',(SELECT count(*) FROM eb_private.backup_upload_parts WHERE generation_id='${oldest}'));ROLLBACK;`),
      ).toEqual({ markers: 0, state: "published", parts: 3 });
    }
  });
  it("rolls back final root and singleton deletion on file persistence failure, then resumes", async () => {
    const { oldest, root } = await prepareSet();
    for (let n = 0; n < 3; n++)
      expect((await retire(oldest)).state).toBe("retirement-progress");
    expect(
      await value(`BEGIN;
   CREATE FUNCTION eb_private.synthetic_root_failure() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'SYNTHETIC_ROOT_FAILURE' USING ERRCODE='P0001';END $trigger$;
   CREATE TRIGGER synthetic_root_failure BEFORE DELETE ON public.file_objects FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_root_failure();
   SET LOCAL ROLE service_role;${refuse(`PERFORM ${retireCommand(oldest)}`, "P0001", "SYNTHETIC_ROOT_FAILURE")}RESET ROLE;
   SELECT jsonb_build_object('generation',(SELECT count(*) FROM public.backup_generations WHERE id='${oldest}'),'root',(SELECT count(*) FROM public.file_objects WHERE id='${root}'),'catalog',(SELECT count(*) FROM eb_private.backup_catalog_objects WHERE generation_id='${oldest}'),'complete',(SELECT completed_at IS NOT NULL FROM eb_private.backup_retirements WHERE generation_id='${oldest}'));ROLLBACK;`),
    ).toEqual({ generation: 1, root: 1, catalog: 1, complete: false });
    expect(await retire(oldest)).toEqual({
      state: "generation-unlinked",
      generationId: oldest,
    });
  });
  it("keeps service maintenance strict and raw retirement state private", async () => {
    for (const role of ["anon", "authenticated"])
      await sql(
        `SET ROLE ${role};${denied(`SELECT ${retireCommand(id(99))}`)}`,
      );
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        "SELECT * FROM eb_private.backup_retirements",
        `SELECT eb_private.fn_backup_retirement_allowed('${id(99)}')`,
        `INSERT INTO eb_private.backup_retirements(generation_id,budget_id) VALUES('${id(99)}','${budget}')`,
      ])
        await sql(`SET ROLE ${role};${denied(statement)}`);
    for (const input of [
      null,
      {},
      { generationId: id(99), limitRows: 0 },
      { generationId: id(99), limitRows: 257 },
      { generationId: id(99), limitRows: 1.5 },
      { generationId: "bad", limitRows: 1 },
      { generationId: id(99), limitRows: 1, actorId: id(1) },
    ])
      await sql(
        `BEGIN;SET LOCAL ROLE service_role;${refuse(`PERFORM public.fn_backup_retire(${json(input)})`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes a new download against retirement at ${isolation}`, async () => {
      const { oldest } = await prepareSet();
      const outputs = await synchronizedSql(database, isolation, [
        {
          prepare: "",
          run: `${claims()}DO $race$ BEGIN PERFORM set_config('synthetic.retire.race',${command(begin(oldest))}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.retire.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.retire.race')`,
        },
        {
          prepare: "",
          run: `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.retire.race',${retireCommand(oldest)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.retire.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.retire.race')`,
        },
      ]);
      const states = outputs.map(
        (output) =>
          z.object({ state: z.string() }).parse(JSON.parse(output)).state,
      );
      expect(["download-ready", "download-unavailable", "retry"]).toContain(
        states[0],
      );
      expect(["retirement-progress", "retirement-blocked", "retry"]).toContain(
        states[1],
      );
      expect(
        await value(
          `SELECT to_jsonb(NOT(EXISTS(SELECT 1 FROM eb_private.backup_downloads WHERE held_generation_id='${oldest}') AND EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id='${oldest}')));`,
        ),
      ).toBe(true);
      if (states[0] === "download-ready")
        expect(await retire(oldest)).toEqual({ state: "retirement-blocked" });
      if (states[1] === "retirement-progress")
        expect(await download(begin(oldest))).toEqual({
          state: "download-unavailable",
        });
    });
    it(`serializes duplicate retirement batches at ${isolation}`, async () => {
      const { oldest, root } = await prepareSet();
      const before = await preserved(oldest, root);
      const outputs = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.retire.race',${retireCommand(oldest, 1)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.retire.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.retire.race')`,
        })),
      );
      const results = outputs.map((output) =>
        z
          .union([
            backupRetirementResultSchema,
            z.strictObject({ state: z.literal("retry") }),
          ])
          .parse(JSON.parse(output)),
      );
      expect(
        results.some((result) => result.state === "retirement-progress"),
      ).toBe(true);
      await drain(oldest);
      expect(await preserved(oldest, root)).toEqual(before);
      expect(
        await value(
          `SELECT count(*)::integer FROM eb_private.backup_object_cleanup WHERE generation_id='${oldest}';`,
        ),
      ).toBe(5);
    });
  }
});
