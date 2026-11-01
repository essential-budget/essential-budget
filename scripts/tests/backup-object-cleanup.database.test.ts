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
import { migrationTransaction, verifyMigration } from "../policy/migrations.js";
import { fixture, id, json, budget } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  refuse,
} from "./backup-snapshot-fixture.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import {
  backupCleanupClaimSchema,
  backupCleanupLeaseSchema,
  backupCleanupFinishRequest,
  type BackupCleanupLease,
} from "../../packages/core/src/backup-object-cleanup.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 },
  partId = id(90),
  args = `'${job}','${token}',1`;
const cleanup = (request: unknown) =>
  `public.fn_backup_object_cleanup(${json(request)})`;
const ledger = `(SELECT jsonb_agg(to_jsonb(c) ORDER BY generation_id,object_id) FROM eb_private.backup_object_cleanup c)`;
const rememberPart = `SELECT set_config('synthetic.cleanup.part',(SELECT jsonb_build_object('id','${partId}','generationId',p->'generationId','entity',p->'entity','offset',p->'offset','rows',p->'rows','start',jsonb_build_object('row',1,'byte',0),'next',p->'next','plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256','ciphertextBytes',184+(p->>'byteCount')::bigint+16*(((p->>'byteCount')::bigint+65535)/65536),'ciphertextSha256',repeat('a',64)) FROM (SELECT eb_private.fn_backup_snapshot_read(${args},1,0,4194304) AS p) q)::text,true);`;
describe("fenced abandoned-backup cleanup with retained late-upload identities", () => {
  let database: DisposableDatabase;
  let historical: unknown;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const worker = (operation: string, input: Record<string, unknown> = {}) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_backup_worker(${json({ ...claim, operation, ...input })});COMMIT;`,
    );
  const rpc = (request: unknown) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT ${cleanup(request)};COMMIT;`,
    );
  const data = async (abandon = true) => {
    await worker("capture");
    const result = z
      .object({
        descriptor: z.object({ generationId: z.uuid(), id: z.uuid() }),
      })
      .parse(
        await value(
          `BEGIN;${rememberPart}SELECT eb_private.fn_backup_upload_reserve(${args},current_setting('synthetic.cleanup.part')::jsonb);COMMIT;`,
        ),
      );
    if (abandon) await worker("abandon", { partId });
    return result.descriptor;
  };
  const catalog = async (abandon = true) => {
    await worker("capture");
    await sql(completeSnapshotData);
    const prepared = catalogResultSchema.parse(await worker("catalog-prepare"));
    if (prepared.state !== "catalog-prepared")
      throw new Error("Expected synthetic catalog");
    if (abandon) await worker("catalog-abandon", { objectId: prepared.id });
    return prepared;
  };
  const take = async () => {
    const result = backupCleanupClaimSchema.parse(
      await rpc({ operation: "claim" }),
    );
    if (result.state !== "cleanup-claimed")
      throw new Error("Expected cleanup lease");
    return backupCleanupLeaseSchema.parse({
      generationId: result.generationId,
      objectId: result.objectId,
      claimToken: result.claimToken,
      claimFence: result.claimFence,
      leaseExpiresAt: result.leaseExpiresAt,
    });
  };
  const finish = (lease: BackupCleanupLease, absent = true) =>
    rpc(backupCleanupFinishRequest(lease, absent));
  const clear = () =>
    sql(
      `DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM eb_private.backup_object_cleanup;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;`,
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    const added = manifest.migrations.find(
      (m) => m.id === "0060_backup_object_cleanup",
    );
    if (!added) throw new Error("Missing cleanup migration");
    await sql(
      migrationTransaction(
        {
          ...manifest,
          migrations: manifest.migrations.filter((m) => m.id !== added.id),
        },
        "hosted",
        sources,
      ),
    );
    await sql(fixture);
    await sql(seed);
    await data();
    await catalog();
    // Exercise enrollment against the exact new SQL only in this positively identified
    // disposable fixture. The production upgrade backup gate remains unchanged.
    const source = sources[added.file]!;
    verifyMigration(added, source);
    await sql(`BEGIN;${source}COMMIT;`);
    historical = await value(
      `SELECT jsonb_build_object('tracked',(SELECT count(*) FROM eb_private.backup_object_cleanup),'data',(SELECT count(*) FROM eb_private.backup_object_cleanup c JOIN eb_private.backup_upload_parts p ON p.generation_id=c.generation_id AND p.id=c.object_id WHERE p.state='abandoned'),'catalogs',(SELECT count(*) FROM eb_private.backup_object_cleanup c JOIN eb_private.backup_catalog_objects p ON p.generation_id=c.generation_id AND p.id=c.object_id WHERE p.state='abandoned'));`,
    );
    await clear();
  });
  beforeEach(async () => {
    await sql(
      `${seed}UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';`,
    );
  });
  afterEach(async () => {
    await clear();
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("enrolls historical abandoned data and catalog objects during the isolated schema change", () => {
    expect(historical).toEqual({ tracked: 2, data: 1, catalogs: 1 });
  });
  it("tracks abandoned identities once and keeps them after generation metadata is removed", async () => {
    const object = await data();
    await worker("abandon", { partId });
    await catalog();
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_object_cleanup;",
      ),
    ).toBe(2);
    await sql("DELETE FROM public.backup_generations;");
    const first = await take();
    expect(first.generationId).toBe(object.generationId);
    expect(first.objectId).toBe(partId);
    expect(await finish(first)).toMatchObject({
      state: "cleanup-recorded",
      generationId: object.generationId,
      objectId: partId,
    });
    const second = await take();
    expect(second.objectId).not.toBe(partId);
    expect(second.generationId).toBe(object.generationId);
    expect(await finish(second)).toMatchObject({ state: "cleanup-recorded" });
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_object_cleanup;",
      ),
    ).toBe(2);
  });
  it("records only observed absence, retains tombstones and reclaims a later due sweep", async () => {
    await data();
    const lease = await take();
    expect(await finish(lease, false)).toMatchObject({
      state: "cleanup-retry",
    });
    expect(
      await value(
        "SELECT jsonb_build_object('failures',failures,'observed',absence_observed_at,'released',claim_token IS NULL,'future',next_run_at>clock_timestamp()) FROM eb_private.backup_object_cleanup;",
      ),
    ).toEqual({ failures: 1, observed: null, released: true, future: true });
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second';",
    );
    const retry = await take();
    expect(retry.claimFence).toBe(2);
    expect(retry.claimToken).not.toBe(lease.claimToken);
    expect(await finish(lease)).toEqual({ state: "lease-lost" });
    expect(await finish(retry)).toMatchObject({ state: "cleanup-recorded" });
    expect(await finish(retry)).toEqual({ state: "lease-lost" });
    expect(
      await value(
        "SELECT jsonb_build_object('failures',failures,'observed',absence_observed_at IS NOT NULL,'retained',count(*) OVER(),'later',next_run_at BETWEEN clock_timestamp()+interval '59 minutes' AND clock_timestamp()+interval '61 minutes') FROM eb_private.backup_object_cleanup;",
      ),
    ).toEqual({ failures: 0, observed: true, retained: 1, later: true });
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET next_run_at=clock_timestamp()-interval '1 second';",
    );
    expect((await take()).claimFence).toBe(3);
  });
  it("never claims live reserved, prepared or verified paths even with a forged cleanup row", async () => {
    const object = await data(false);
    await sql(
      `INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) VALUES('${object.generationId}','${object.id}');`,
    );
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    await worker("abandon", { partId });
    const catalogWork = await catalog(false);
    await sql(
      `INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) VALUES('${catalogWork.generationId}','${catalogWork.id}');`,
    );
    const old = await take();
    expect(old.objectId).toBe(partId);
    await finish(old);
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    const fields = {
      objectId: catalogWork.id,
      ciphertextBytes:
        184 +
        catalogWork.plaintextBytes +
        16 * Math.ceil(catalogWork.plaintextBytes / 65536),
      ciphertextSha256: "b".repeat(64),
    };
    await worker("catalog-reserve", fields);
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    await worker("catalog-verify", fields);
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    await sql(
      `INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) SELECT generation_id,id FROM eb_private.backup_upload_parts WHERE state='verified' ON CONFLICT DO NOTHING;`,
    );
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
  });
  it("protects registered archive objects and refuses finish after new protected metadata", async () => {
    const object = await data();
    const lease = await take();
    await sql(
      `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at) VALUES('${object.id}','${budget}','archive-part','confirmed','application/octet-stream',repeat('a',64),201,clock_timestamp());`,
    );
    expect(await finish(lease)).toEqual({ state: "cleanup-blocked" });
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET lease_expires_at=clock_timestamp()-interval '1 second';",
    );
    expect(await rpc({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    expect(
      await value("SELECT count(*)::integer FROM public.file_objects;"),
    ).toBe(1);
  });
  it("requires the exact current lease, identity and safe fence", async () => {
    await data();
    const lease = await take();
    for (const change of [
      { generationId: id(99) },
      { objectId: id(99) },
      { claimToken: id(99) },
      { claimFence: 2 },
    ])
      expect(await finish({ ...lease, ...change })).toEqual({
        state: "lease-lost",
      });
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET lease_expires_at=clock_timestamp()-interval '1 second';",
    );
    expect(await finish(lease)).toEqual({ state: "lease-lost" });
    const next = await take();
    expect(next.claimFence).toBe(2);
    expect(await finish(lease)).toEqual({ state: "lease-lost" });
    expect(await finish(next)).toMatchObject({ state: "cleanup-recorded" });
  });
  it("rejects browser and raw access and malformed service operations", async () => {
    await data();
    const lease = await take(),
      done = backupCleanupFinishRequest(lease, true);
    for (const role of ["anon", "authenticated"])
      for (const input of [{ operation: "claim" }, done])
        await expect(
          sql(`SET ROLE ${role};SELECT ${cleanup(input)};`),
        ).rejects.toThrow();
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        "SELECT * FROM eb_private.backup_object_cleanup",
        "SELECT eb_private.fn_backup_cleanup_claim()",
        `SELECT eb_private.fn_backup_cleanup_allowed('${lease.generationId}','${lease.objectId}')`,
        `SELECT eb_private.fn_backup_cleanup_finish('${lease.generationId}','${lease.objectId}','${lease.claimToken}',1,true)`,
      ])
        await expect(sql(`SET ROLE ${role};${statement};`)).rejects.toThrow();
    for (const input of [
      null,
      {},
      { operation: "claim", prefix: "../" },
      { ...done, operation: "delete" },
      { ...done, absent: "true" },
      { ...done, claimToken: "bad" },
      { ...done, claimFence: 0 },
      { ...done, claimFence: 1.5 },
      { ...done, claimFence: Number.MAX_SAFE_INTEGER + 1 },
      { ...done, bucket: "eb-images" },
    ])
      await sql(
        `SET ROLE service_role;${refuse(`PERFORM ${cleanup(input)}`, "22023", "EB_INVALID_INPUT")}`,
      );
  });
  it("rolls back tracking when abandonment loses its lease before the committed handoff", async () => {
    await data(false);
    expect(
      await value(
        `BEGIN;CREATE FUNCTION eb_private.synthetic_delay_cleanup_tracking() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.4);RETURN NEW;END $delay$;CREATE TRIGGER synthetic_delay_cleanup_tracking AFTER INSERT ON eb_private.backup_object_cleanup FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_delay_cleanup_tracking();UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';SET LOCAL ROLE service_role;SELECT set_config('synthetic.cleanup.reply',public.fn_backup_worker(${json({ ...claim, operation: "abandon", partId })})::text,true);RESET ROLE;SELECT jsonb_build_object('reply',current_setting('synthetic.cleanup.reply')::jsonb,'tracked',(SELECT count(*) FROM eb_private.backup_object_cleanup),'state',(SELECT state FROM eb_private.backup_upload_parts));ROLLBACK;`,
      ),
    ).toEqual({
      reply: { state: "lease-lost" },
      tracked: 0,
      state: "reserved",
    });
  });
  for (const operation of ["claim", "finish"] as const)
    it(`rolls back ${operation} on late private write expiry`, async () => {
      await data();
      const lease = operation === "finish" ? await take() : null;
      const request = lease
        ? backupCleanupFinishRequest(lease, true)
        : { operation: "claim" };
      const prepare = lease
        ? "UPDATE eb_private.backup_object_cleanup SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';"
        : "";
      const trigger = lease
        ? "PERFORM pg_sleep(0.4);"
        : "NEW.lease_expires_at:=clock_timestamp()-interval '1 second';";
      expect(
        await value(
          `BEGIN;${prepare}SELECT set_config('synthetic.cleanup.before',${ledger}::text,true);CREATE FUNCTION eb_private.synthetic_delay_cleanup_write() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN ${trigger} RETURN NEW;END $delay$;CREATE TRIGGER synthetic_delay_cleanup_write BEFORE UPDATE ON eb_private.backup_object_cleanup FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_delay_cleanup_write();SET LOCAL ROLE service_role;SELECT set_config('synthetic.cleanup.reply',${cleanup(request)}::text,true);RESET ROLE;SELECT jsonb_build_object('reply',current_setting('synthetic.cleanup.reply')::jsonb,'unchanged',current_setting('synthetic.cleanup.before')::jsonb=${ledger});ROLLBACK;`,
        ),
      ).toEqual({ reply: { state: "lease-lost" }, unchanged: true });
    });
  for (const operation of ["claim", "finish"] as const)
    it(`rolls back ${operation} when the outer RPC handoff expires`, async () => {
      await data();
      const lease = operation === "finish" ? await take() : null;
      const input = lease
        ? backupCleanupFinishRequest(lease, true)
        : { operation: "claim" };
      const setup = lease
        ? "UPDATE eb_private.backup_object_cleanup SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';"
        : "";
      const wrapper = lease
        ? `
   ALTER FUNCTION eb_private.fn_backup_cleanup_finish(uuid,uuid,uuid,bigint,boolean) RENAME TO synthetic_cleanup_finish;
   CREATE FUNCTION eb_private.fn_backup_cleanup_finish(g uuid,o uuid,t uuid,f bigint,a boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$ DECLARE r jsonb;BEGIN r:=eb_private.synthetic_cleanup_finish(g,o,t,f,a);PERFORM pg_sleep(0.4);RETURN r;END $delay$;`
        : `
   ALTER FUNCTION eb_private.fn_backup_cleanup_claim() RENAME TO synthetic_cleanup_claim;
   CREATE FUNCTION eb_private.fn_backup_cleanup_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$ DECLARE r jsonb;e timestamptz;BEGIN r:=eb_private.synthetic_cleanup_claim();e:=clock_timestamp()+interval '200 milliseconds';UPDATE eb_private.backup_object_cleanup SET lease_expires_at=e WHERE claim_token=(r->>'claimToken')::uuid;PERFORM pg_sleep(0.4);RETURN r||jsonb_build_object('leaseExpiresAt',to_char(e AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));END $delay$;`;
      expect(
        await value(
          `BEGIN;${setup}SELECT set_config('synthetic.cleanup.before',${ledger}::text,true);${wrapper}SET LOCAL ROLE service_role;SELECT set_config('synthetic.cleanup.reply',${cleanup(input)}::text,true);RESET ROLE;SELECT jsonb_build_object('reply',current_setting('synthetic.cleanup.reply')::jsonb,'unchanged',current_setting('synthetic.cleanup.before')::jsonb=${ledger});ROLLBACK;`,
        ),
      ).toEqual({ reply: { state: "lease-lost" }, unchanged: true });
    });
  it("bounds retries and refuses fence overflow without changing durable identity", async () => {
    await data();
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET claim_fence=9007199254740991;",
    );
    await sql(
      `SET ROLE service_role;${refuse(`PERFORM ${cleanup({ operation: "claim" })}`, "22003", "EB_BACKUP_CLEANUP_EXHAUSTED")}`,
    );
    expect(
      await value(
        "SELECT to_jsonb(claim_token IS NULL) FROM eb_private.backup_object_cleanup;",
      ),
    ).toBe(true);
    await sql(
      "UPDATE eb_private.backup_object_cleanup SET claim_fence=0,failures=8;",
    );
    const lease = await take();
    expect(await finish(lease, false)).toMatchObject({
      state: "cleanup-retry",
    });
    expect(
      await value(
        "SELECT jsonb_build_object('failures',failures,'bounded',next_run_at BETWEEN clock_timestamp()+interval '290 seconds' AND clock_timestamp()+interval '301 seconds') FROM eb_private.backup_object_cleanup;",
      ),
    ).toEqual({ failures: 8, bounded: true });
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes cleanup claims and receipts at ${isolation}`, async () => {
      await data();
      const race = async (input: unknown) =>
        synchronizedSql(
          database,
          isolation,
          [0, 1].map(() => ({
            prepare: "",
            run: `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.cleanup.race',${cleanup(input)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.cleanup.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.cleanup.race')`,
          })),
        );
      const result = z
        .array(
          z.union([
            backupCleanupClaimSchema,
            z.strictObject({ state: z.literal("retry") }),
          ]),
        )
        .parse(
          (await race({ operation: "claim" })).map((text) => JSON.parse(text)),
        );
      const winner = result.find((item) => item.state === "cleanup-claimed");
      if (winner?.state !== "cleanup-claimed")
        throw new Error("Expected one successful claim");
      expect(
        result.filter((item) => item.state === "cleanup-claimed"),
      ).toHaveLength(1);
      const lease = backupCleanupLeaseSchema.parse({
        generationId: winner.generationId,
        objectId: winner.objectId,
        claimToken: winner.claimToken,
        claimFence: winner.claimFence,
        leaseExpiresAt: winner.leaseExpiresAt,
      });
      const states = (await race(backupCleanupFinishRequest(lease, true))).map(
        (text) =>
          z
            .object({
              state: z.enum(["cleanup-recorded", "lease-lost", "retry"]),
            })
            .parse(JSON.parse(text)).state,
      );
      expect(
        states.filter((state) => state === "cleanup-recorded"),
      ).toHaveLength(1);
      expect(
        await value(
          "SELECT jsonb_build_object('fence',claim_fence,'retained',count(*) OVER(),'released',claim_token IS NULL,'observed',absence_observed_at IS NOT NULL) FROM eb_private.backup_object_cleanup;",
        ),
      ).toEqual({ fence: 1, retained: 1, released: true, observed: true });
    });
});
