import { z } from "zod";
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
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
} from "./backup-snapshot-fixture.js";
import { catalogResultSchema } from "../../packages/core/src/backup-catalog-work.js";
import { backupPublicationResultSchema } from "../../packages/core/src/backup-publication.js";
import { synchronizedSql } from "./database-race.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const nextClaim = { jobId: id(85), claimToken: id(86), claimFence: 1 };
const request = (
  operation: string,
  input: Record<string, unknown> = {},
  lease = claim,
) => `public.fn_backup_worker(${json({ ...lease, operation, ...input })})`;
describe("atomic hosted backup publication", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const rpc = (
    operation: string,
    input: Record<string, unknown> = {},
    lease = claim,
  ) =>
    value(
      `BEGIN;SET LOCAL ROLE service_role;SELECT ${request(operation, input, lease)};COMMIT;`,
    );
  const ready = async (lease = claim) => {
    await rpc("capture", {}, lease);
    await sql(
      completeSnapshotData
        .replaceAll(job, lease.jobId)
        .replaceAll(token, lease.claimToken),
    );
    for (let count = 0; count < 5; count++) {
      const work = catalogResultSchema.parse(
        await rpc("catalog-prepare", {}, lease),
      );
      if (work.state === "catalog-complete") {
        await rpc("image-prepare", {}, lease);
        return work;
      }
      if (work.state !== "catalog-prepared")
        throw new Error("Expected synthetic catalog preparation");
      const fields = {
        objectId: work.id,
        ciphertextBytes:
          184 +
          work.plaintextBytes +
          16 * Math.ceil(work.plaintextBytes / 65536),
        ciphertextSha256: "b".repeat(64),
      };
      await rpc("catalog-reserve", fields, lease);
      await rpc("catalog-verify", fields, lease);
    }
    throw new Error("Synthetic catalog work bound exceeded");
  };
  const second = () =>
    sql(`INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
    SELECT '${nextClaim.jobId}',actor_id,scope_kind,scope_id,kind,'synthetic-second-publication',input_revision,'running',1,1,'${nextClaim.claimToken}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';
    INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${nextClaim.jobId}',1,1);SELECT pg_sleep(0.01);`);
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
      `DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;UPDATE public.budget_access SET role='owner' WHERE user_id='${id(1)}' AND budget_id='${budget}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("keeps capture and catalog prerequisites distinct before any pointer exists", async () => {
    expect(await rpc("publish")).toEqual({ state: "capture-required" });
    await rpc("capture");
    expect(await rpc("publish")).toEqual({ state: "catalog-required" });
    expect(
      await value("SELECT count(*)::integer FROM public.backup_current;"),
    ).toBe(0);
  });
  it("publishes once, registers the exact verified root and replays its receipt", async () => {
    const catalog = await ready();
    const published = backupPublicationResultSchema.parse(await rpc("publish"));
    expect(published).toEqual({
      state: "generation-published",
      generationId: catalog.generationId,
      previousGenerationId: null,
      root: catalog.root,
    });
    expect(await rpc("publish")).toEqual(published);
    expect(
      await value(
        `SELECT jsonb_build_object('generation',c.generation_id,'state',g.state,'version',g.version,'manifest',g.manifest_object_id,'bytes',f.byte_size,'sha256',f.sha256,'receipts',(SELECT count(*) FROM eb_private.backup_publications)) FROM public.backup_current c JOIN public.backup_generations g ON g.id=c.generation_id JOIN public.file_objects f ON f.id=g.manifest_object_id;`,
      ),
    ).toEqual({
      generation: catalog.generationId,
      state: "published",
      version: 2,
      manifest: catalog.root.id,
      bytes: catalog.root.ciphertextBytes,
      sha256: catalog.root.ciphertextSha256,
      receipts: 1,
    });
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_snapshot_rows;",
      ),
    ).toBe(2);
  });
  it("retains the previous generation and never moves the pointer backward on an old retry", async () => {
    const first = await ready();
    const old = await rpc("publish");
    await second();
    const newer = await ready(nextClaim);
    expect(await rpc("publish", {}, nextClaim)).toMatchObject({
      state: "generation-published",
      generationId: newer.generationId,
      previousGenerationId: first.generationId,
    });
    expect(await rpc("publish")).toEqual(old);
    expect(
      await value("SELECT to_jsonb(generation_id) FROM public.backup_current;"),
    ).toBe(newer.generationId);
    expect(
      await value(
        "SELECT count(*)::integer FROM public.backup_generations WHERE state='published';",
      ),
    ).toBe(2);
    expect(
      await value(
        "SELECT count(*)::integer FROM public.file_objects WHERE kind='archive-part' AND state='confirmed';",
      ),
    ).toBe(2);
  });
  it("preserves the good pointer when new image verification is incomplete", async () => {
    const first = await ready();
    await rpc("publish");
    await second();
    const newer = await ready(nextClaim);
    await sql(
      `DELETE FROM eb_private.backup_image_progress WHERE generation_id='${newer.generationId}';`,
    );
    expect(await rpc("publish", {}, nextClaim)).toEqual({
      state: "image-required",
    });
    expect(
      await value("SELECT to_jsonb(generation_id) FROM public.backup_current;"),
    ).toBe(first.generationId);
    expect(
      await value(
        `SELECT to_jsonb(state) FROM public.backup_generations WHERE id='${newer.generationId}';`,
      ),
    ).toBe("pending");
  });
  it("refuses stale captured generations after a newer backup publishes", async () => {
    const older = await ready();
    await second();
    const newer = await ready(nextClaim);
    await rpc("publish", {}, nextClaim);
    expect(await rpc("publish")).toEqual({
      state: "generation-superseded",
      generationId: older.generationId,
      currentGenerationId: newer.generationId,
    });
    expect(
      await value("SELECT to_jsonb(generation_id) FROM public.backup_current;"),
    ).toBe(newer.generationId);
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_publications;",
      ),
    ).toBe(1);
  });
  it("rechecks current owner and cancellation on committed publication replay", async () => {
    await ready();
    await rpc("publish");
    for (const [change, state] of [
      [
        `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}';`,
        "denied",
      ],
      [
        "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
        "cancelled",
      ],
      ["UPDATE public.jobs SET lease_token=gen_random_uuid();", "lease-lost"],
    ])
      expect(
        await value(
          `BEGIN;${change}SET LOCAL ROLE service_role;SELECT ${request("publish")};ROLLBACK;`,
        ),
      ).toEqual({ state });
  });
  it("rolls back the pointer, root registration and publication receipt on late expiry", async () => {
    await ready();
    expect(
      await value(`BEGIN;
      CREATE FUNCTION eb_private.synthetic_delay_publication() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.4);RETURN NEW;END $delay$;
      CREATE TRIGGER synthetic_delay_publication BEFORE INSERT ON public.backup_current FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_delay_publication();
      UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
      SET LOCAL ROLE service_role;SELECT set_config('synthetic.publication.reply',${request("publish")}::text,true);RESET ROLE;
      SELECT jsonb_build_object('reply',current_setting('synthetic.publication.reply')::jsonb,'current',(SELECT count(*) FROM public.backup_current),'files',(SELECT count(*) FROM public.file_objects),'receipts',(SELECT count(*) FROM eb_private.backup_publications),'state',(SELECT state FROM public.backup_generations));ROLLBACK;`),
    ).toEqual({
      reply: { state: "lease-lost" },
      current: 0,
      files: 0,
      receipts: 0,
      state: "pending",
    });
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes duplicate publication at ${isolation}`, async () => {
      const catalog = await ready();
      const results = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `DO $race$ BEGIN PERFORM set_config('synthetic.publication.race',${request("publish")}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.publication.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.publication.race')`,
        })),
      );
      const states = results.map(
        (result) =>
          z
            .object({ state: z.enum(["generation-published", "retry"]) })
            .parse(JSON.parse(result)).state,
      );
      expect(states).toContain("generation-published");
      expect(
        await value(
          "SELECT to_jsonb(generation_id) FROM public.backup_current;",
        ),
      ).toBe(catalog.generationId);
      expect(
        await value(
          "SELECT jsonb_build_array((SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM eb_private.backup_publications),(SELECT version FROM public.backup_generations));",
        ),
      ).toEqual([1, 1, 2]);
    });
  for (const replay of [false, true])
    it(`withholds ${replay ? "committed replay" : "new publication"} and preserves prior state when the outer handoff expires`, async () => {
      await ready();
      if (replay) await rpc("publish");
      const state = `jsonb_build_object('generations',(SELECT jsonb_agg(to_jsonb(g)) FROM public.backup_generations g),'current',COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM public.backup_current c),'[]'::jsonb),'files',COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM public.file_objects f),'[]'::jsonb),'receipts',COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM eb_private.backup_publications p),'[]'::jsonb))`;
      expect(
        await value(`BEGIN;SELECT set_config('synthetic.publish.before',${state}::text,true);
        ALTER FUNCTION eb_private.fn_backup_publication_authorize(uuid,uuid,bigint) RENAME TO synthetic_publication_authorize;
        CREATE FUNCTION eb_private.fn_backup_publication_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$
        DECLARE result jsonb;n integer;BEGIN result:=eb_private.synthetic_publication_authorize(target_job,token,fence_value);
          n:=COALESCE(NULLIF(current_setting('synthetic.publication.calls',true),''),'0')::integer+1;PERFORM set_config('synthetic.publication.calls',n::text,true);
          IF n=2 THEN PERFORM pg_sleep(0.4);END IF;RETURN result;END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SET LOCAL ROLE service_role;SELECT set_config('synthetic.publish.reply',${request("publish")}::text,true);RESET ROLE;
        SELECT jsonb_build_object('reply',current_setting('synthetic.publish.reply')::jsonb,'unchanged',current_setting('synthetic.publish.before')::jsonb=${state});ROLLBACK;`),
      ).toEqual({ reply: { state: "lease-lost" }, unchanged: true });
    });
  it("keeps publication receipts and replay authority inaccessible to browser and service roles", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        "SELECT * FROM eb_private.backup_publications",
        `SELECT eb_private.fn_backup_publication_authorize('${job}','${token}',1)`,
        `SELECT eb_private.fn_backup_publish('${job}','${token}',1)`,
      ])
        await expect(sql(`SET ROLE ${role};${statement};`)).rejects.toThrow();
  });
});
