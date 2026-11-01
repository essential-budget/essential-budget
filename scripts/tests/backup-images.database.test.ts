import { synchronizedSql } from "./database-race.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  remember,
  imageSeed,
  image,
  refuse,
} from "./backup-snapshot-fixture.js";
const claim = { jobId: job, claimToken: token, claimFence: 1 };
const prepare = `public.fn_backup_worker(${json({ ...claim, operation: "image-prepare" })})`;
const work = "current_setting('synthetic.backup.image')::jsonb";
const verify = (patch = "'{}'::jsonb") =>
  `public.fn_backup_worker(${json({ ...claim, operation: "image-verify" })}||jsonb_build_object('position',${work}->'position','objectId',${work}->'objectId','metadata',${work}->'metadata')||${patch})`;
const rememberImage = `SELECT set_config('synthetic.backup.image',${prepare}::text,true);`;
describe("fenced captured image verification", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const run = async (query: string, images = true, captured = true) =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${seed}${images ? imageSeed : ""}${captured ? remember : ""}${query}ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    ) as unknown;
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
  it("requires capture and records an exact zero-image terminal cursor", async () => {
    expect(
      await run(`SET LOCAL ROLE service_role;SELECT ${prepare};`, false, false),
    ).toEqual({ state: "capture-required" });
    expect(
      await run(`SET LOCAL ROLE service_role;SELECT ${prepare};`, false),
    ).toMatchObject({ state: "images-complete", imageCount: 0 });
  });
  it("replays preparation and exact verification without duplicate progress", async () => {
    expect(
      await run(
        `${rememberImage}SET LOCAL ROLE service_role;SELECT to_jsonb(${prepare}=${work});`,
      ),
    ).toBe(true);
    expect(
      await run(
        `${rememberImage}SET LOCAL ROLE service_role;SELECT set_config('synthetic.backup.verified',${verify()}::text,true);SELECT to_jsonb(${verify()}=current_setting('synthetic.backup.verified')::jsonb);`,
      ),
    ).toBe(true);
    expect(
      await run(
        `${rememberImage}SET LOCAL ROLE service_role;SELECT ${verify()};SELECT ${prepare};`,
      ),
    ).toMatchObject({ state: "images-complete", imageCount: 1 });
    expect(
      await run(
        `${rememberImage}SELECT ${verify()};SELECT to_jsonb(verified_count) FROM eb_private.backup_image_progress;`,
      ),
    ).toBe(1);
  });
  it("binds positions, image identities and every captured metadata field", async () => {
    for (const patch of [
      { objectId: id(99) },
      {
        metadata: {
          mimeType: "image/jpeg",
          byteSize: 100,
          sha256: "a".repeat(64),
          width: 5,
          height: 5,
        },
      },
      {
        metadata: {
          mimeType: "image/png",
          byteSize: 101,
          sha256: "a".repeat(64),
          width: 5,
          height: 5,
        },
      },
      {
        metadata: {
          mimeType: "image/png",
          byteSize: 100,
          sha256: "b".repeat(64),
          width: 5,
          height: 5,
        },
      },
      {
        metadata: {
          mimeType: "image/png",
          byteSize: 100,
          sha256: "a".repeat(64),
          width: 6,
          height: 5,
        },
      },
      {
        metadata: {
          mimeType: "image/png",
          byteSize: 100,
          sha256: "a".repeat(64),
          width: 5,
          height: 6,
        },
      },
    ])
      expect(
        await run(
          `${rememberImage}SET LOCAL ROLE service_role;${refuse(`PERFORM ${verify(json(patch))}`, "22023", "EB_INVALID_IMAGE")}RESET ROLE;SELECT to_jsonb(verified_count) FROM eb_private.backup_image_progress;`,
        ),
      ).toBe(0);
    expect(
      await run(
        `${rememberImage}${refuse(`PERFORM ${verify(json({ position: 2 }))}`, "55000", "EB_BACKUP_CURSOR_CONFLICT")}SELECT to_jsonb(verified_count) FROM eb_private.backup_image_progress;`,
      ),
    ).toBe(0);
  });
  it("requires a retained immutable backup pin before recording verification", async () => {
    expect(
      await run(
        `${rememberImage}DELETE FROM public.object_pins;SET LOCAL ROLE service_role;SELECT ${verify()};`,
      ),
    ).toEqual({ state: "image-required" });
    expect(
      await run(
        `${rememberImage}DELETE FROM eb_private.backup_image_progress;SET LOCAL ROLE service_role;SELECT ${verify()};`,
      ),
    ).toEqual({ state: "image-required" });
  });
  it("refuses invalid input and browser dispatch before exposing metadata", async () => {
    for (const role of ["anon", "authenticated"])
      for (const query of [prepare, verify()])
        expect(
          await run(
            `${rememberImage}SET LOCAL ROLE ${role};DO $test$ BEGIN BEGIN PERFORM ${query};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected browser denial';END $test$;SELECT to_jsonb(true);`,
          ),
        ).toBe(true);
    for (const patch of [
      { position: 0 },
      { position: 1.5 },
      { position: Number.MAX_SAFE_INTEGER + 1 },
      { objectId: "bad" },
      { actorId: id(1) },
    ])
      expect(
        await run(
          `${rememberImage}SET LOCAL ROLE service_role;${refuse(`PERFORM ${verify(json(patch))}`, "22023", "EB_INVALID_INPUT")}SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
  });
  it("retains exact owner, cancellation, token and attempt fences", async () => {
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
      for (const query of [prepare, verify()])
        expect(
          await run(
            `${rememberImage}${change}SET LOCAL ROLE service_role;SELECT ${query};`,
          ),
        ).toEqual({ state });
  });
  for (const action of ["prepare", "verify"])
    it(`rolls back ${action} when a write expires the lease`, async () => {
      const statement = action === "prepare" ? prepare : verify();
      expect(
        await run(`${action === "verify" ? rememberImage : ""}
        CREATE FUNCTION eb_private.synthetic_delay_image() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.4);RETURN NEW;END $delay$;
        CREATE TRIGGER synthetic_delay_image BEFORE ${action === "prepare" ? "INSERT" : "UPDATE"} ON eb_private.backup_image_progress FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_delay_image();
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SET LOCAL ROLE service_role;SELECT set_config('synthetic.image.reply',${statement}::text,true);RESET ROLE;
        SELECT jsonb_build_object('reply',current_setting('synthetic.image.reply')::jsonb,'count',(SELECT count(*) FROM eb_private.backup_image_progress),'done',COALESCE((SELECT verified_count FROM eb_private.backup_image_progress),0));`),
      ).toEqual({
        reply: { state: "lease-lost" },
        count: action === "prepare" ? 0 : 1,
        done: 0,
      });
    });
  for (const action of ["prepare", "verify"])
    it(`rolls back ${action} when only the outer response handoff expires`, async () => {
      const statement = action === "prepare" ? prepare : verify();
      expect(
        await run(`${action === "verify" ? rememberImage : ""}
        ALTER FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint) RENAME TO synthetic_image_worker_authorize;
        CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$
        DECLARE result jsonb;n integer;
        BEGIN result:=eb_private.synthetic_image_worker_authorize(target_job,token,fence_value);
          n:=COALESCE(NULLIF(current_setting('synthetic.image.worker.calls',true),''),'0')::integer+1;
          PERFORM set_config('synthetic.image.worker.calls',n::text,true);IF n=2 THEN PERFORM pg_sleep(0.4);END IF;RETURN result;END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SET LOCAL ROLE service_role;SELECT set_config('synthetic.image.reply',${statement}::text,true);RESET ROLE;
        SELECT jsonb_build_object('reply',current_setting('synthetic.image.reply')::jsonb,'count',(SELECT count(*) FROM eb_private.backup_image_progress),'done',COALESCE((SELECT verified_count FROM eb_private.backup_image_progress),0));`),
      ).toEqual({
        reply: { state: "lease-lost" },
        count: action === "prepare" ? 0 : 1,
        done: 0,
      });
    });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes duplicate image verification at ${isolation}`, async () => {
      try {
        await sql(
          `BEGIN;${seed}${imageSeed}${remember}SELECT ${prepare};COMMIT;`,
        );
        const statement = `public.fn_backup_worker(${json({ ...claim, operation: "image-verify", position: 1, objectId: image, metadata: { mimeType: "image/png", byteSize: 100, sha256: "a".repeat(64), width: 5, height: 5 } })})`;
        const replies = await synchronizedSql(
          database,
          isolation,
          [0, 1].map(() => ({
            prepare: "",
            run: `DO $race$ BEGIN PERFORM set_config('synthetic.image.race',${statement}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.image.race','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.image.race')`,
          })),
        );
        const states = replies.map(
          (reply) =>
            z
              .object({ state: z.enum(["image-verified", "retry"]) })
              .parse(JSON.parse(reply)).state,
        );
        expect(states).toContain("image-verified");
        expect(
          await sql(
            "SELECT verified_count FROM eb_private.backup_image_progress;",
          ),
        ).toBe("1");
      } finally {
        await sql(
          "DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;",
        );
      }
    });
  it("keeps raw progress and all image primitives private even to the service role", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        "SELECT * FROM eb_private.backup_image_progress",
        `SELECT eb_private.fn_backup_image_work('${id(99)}',1)`,
        `SELECT eb_private.fn_backup_image_prepare('${job}','${token}',1)`,
        `SELECT eb_private.fn_backup_image_verify('${job}','${token}',1,1,'${image}',${json({ mimeType: "image/png", byteSize: 100, sha256: "a".repeat(64), width: 5, height: 5 })})`,
      ])
        expect(
          await run(
            `SET LOCAL ROLE ${role};DO $denial$ BEGIN BEGIN PERFORM * FROM (${statement}) q;EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected private image denial';END $denial$;SELECT to_jsonb(true);`,
          ),
        ).toBe(true);
  });
});
