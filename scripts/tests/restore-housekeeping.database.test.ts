import { createJobDispatchHandler } from "../../packages/platform/src/server/job-service-handler.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, afterEach, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { manifest, auth, begin } from "./portable-restore-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { restoreHousekeepingResultSchema } from "../../packages/core/src/restore-maintenance.js";
const rpc = (value: unknown = { limitRows: 256 }) =>
  `public.fn_portable_restore_housekeeping(${json(value)})`;
const session = (
  number: number,
  expiry = "clock_timestamp()-interval '1 hour'",
  state = "receiving",
) =>
  `INSERT INTO eb_private.portable_restore_sessions(id,actor_id,instance_id,request_id,manifest,expires_at,state) VALUES('${id(number)}','${id(1)}',(SELECT instance_id FROM eb_private.identity_state WHERE singleton),'${id(number)}',${json(manifest())},${expiry},'${state}');`;
describe("scheduled bounded restore staging disposal", () => {
  let database: DisposableDatabase;
  const value = async () => {
    const output = await database.sql(
      `BEGIN;SET LOCAL ROLE service_role;SELECT ${rpc()};COMMIT;`,
    );
    return restoreHousekeepingResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? "null"),
    );
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterEach(async () => {
    await database.sql(`DO $test$ DECLARE target uuid; BEGIN
      FOR target IN SELECT id FROM eb_private.portable_restore_sessions LOOP
        WHILE EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=target) LOOP
          UPDATE eb_private.portable_restore_sessions SET state='discarding' WHERE id=target;
          PERFORM eb_private.fn_portable_restore_purge(target,true);
        END LOOP;
      END LOOP; END $test$;DELETE FROM eb_private.portable_restore_image_cleanup;`);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("exposes only the hardened service function and no staging table access", async () => {
    expect(
      await database.sql(
        `SELECT has_function_privilege('service_role','public.fn_portable_restore_housekeeping(jsonb)','EXECUTE'),has_table_privilege('service_role','eb_private.portable_restore_sessions','SELECT,INSERT,UPDATE,DELETE'),has_function_privilege('service_role','eb_private.fn_portable_restore_purge(uuid,boolean)','EXECUTE');`,
      ),
    ).toBe("t|f|f");
    // The shared barrier establishes its snapshot with an owner-only table read.
    expect(
      await database.sql(
        "SELECT has_table_privilege('service_role','public.budgets','SELECT');",
      ),
    ).toBe("f");
    expect(
      await database.sql(
        `SELECT prosecdef,proconfig::text FROM pg_proc WHERE oid='public.fn_portable_restore_housekeeping(jsonb)'::regprocedure;`,
      ),
    ).toBe("t|{search_path=pg_catalog}");
    for (const role of ["anon", "authenticated"]) {
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','public.fn_portable_restore_housekeeping(jsonb)','EXECUTE');`,
        ),
      ).toBe("f");
      await expect(
        database.sql(`BEGIN;SET LOCAL ROLE ${role};SELECT ${rpc()};ROLLBACK;`),
      ).rejects.toThrow("Disposable database");
    }
  });
  it("refuses malformed requests and caller-selected identities before disposal", async () => {
    await database.sql(session(20000));
    for (const request of [
      null,
      {},
      [],
      { limitRows: 0 },
      { limitRows: 257 },
      { limitRows: "256" },
      { limitRows: 256, stageId: id(20000) },
      { limitRows: 256, actorId: id(1) },
    ])
      await database.sql(
        `BEGIN;SET LOCAL ROLE service_role;${refuse(`PERFORM ${rpc(request)}`, "22023", "EB_RECOVERY_INVALID")}ROLLBACK;`,
      );
    expect(
      await database.sql(
        "SELECT count(*) FROM eb_private.portable_restore_sessions;",
      ),
    ).toBe("1");
  });
  it("leaves active restores untouched and reports idle without exposing identities", async () => {
    await database.sql(session(20000, "clock_timestamp()+interval '1 hour'"));
    expect(await value()).toEqual({ state: "idle", removed: 0 });
    expect(
      await database.sql(
        `SELECT state FROM eb_private.portable_restore_sessions WHERE id='${id(20000)}';`,
      ),
    ).toBe("receiving");
  });
  it("disposes exactly one oldest eligible stage per invocation", async () => {
    await database.sql(
      session(20001, "clock_timestamp()-interval '2 hours'") +
        session(20002) +
        session(20003, "clock_timestamp()+interval '1 hour'"),
    );
    expect(await value()).toEqual({ state: "absent", removed: 1 });
    expect(
      await database.sql(
        `SELECT string_agg(id::text,',' ORDER BY id) FROM eb_private.portable_restore_sessions;`,
      ),
    ).toBe([id(20002), id(20003)].join(","));
    expect(await value()).toEqual({ state: "absent", removed: 1 });
    expect(await value()).toEqual({ state: "idle", removed: 0 });
  });
  it("resumes cancelled staging before its original expiry", async () => {
    await database.sql(
      session(20000, "clock_timestamp()+interval '1 hour'", "discarding"),
    );
    expect(await value()).toEqual({ state: "absent", removed: 1 });
  });
  it("bounds all staging deletions and resumes until the root can be removed", async () => {
    await database.sql(
      session(20000) +
        `INSERT INTO eb_private.portable_restore_streams(stage_id,entity) VALUES('${id(20000)}','account');
      INSERT INTO eb_private.portable_restore_fragments(stage_id,entity,byte_offset,payload) SELECT '${id(20000)}','account',n,'e30K' FROM generate_series(1,300) n;`,
    );
    expect(await value()).toEqual({ state: "discarding", removed: 256 });
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.portable_restore_fragments;`,
      ),
    ).toBe("44");
    expect(await value()).toEqual({ state: "absent", removed: 46 });
    expect(await value()).toEqual({ state: "idle", removed: 0 });
  });
  it("cleans an authorized expired stage after its originating session is revoked", async () => {
    const output = await database.sql(
      `BEGIN;${auth()}SELECT ${begin()};COMMIT;`,
    );
    const stage = (
      JSON.parse(output.split("\n").at(-2) ?? "null") as { stageId: string }
    ).stageId;
    const revoked = await database.sql(
      `BEGIN;DELETE FROM auth.sessions WHERE id='${id(101)}';UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${stage}';SET LOCAL ROLE service_role;SELECT ${rpc()};ROLLBACK;`,
    );
    expect(JSON.parse(revoked.split("\n").at(-2) ?? "null")).toEqual({
      state: "absent",
      removed: 3,
    });
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.portable_restore_sessions WHERE id='${stage}';`,
      ),
    ).toBe("1");
    await database.sql(
      `UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${stage}';`,
    );
    expect((await value()).state).toBe("absent");
  });
  it("hands retired image identity to cleanup before removing the staging root", async () => {
    await database.sql(
      session(20000) +
        `INSERT INTO eb_private.portable_restore_images(stage_id,source_id,object_id,metadata) VALUES('${id(20000)}','${id(20004)}','${id(20005)}',${json({ mimeType: "image/png", byteSize: 10, width: 1, height: 1, sha256: "a".repeat(64) })});`,
    );
    expect(await value()).toEqual({ state: "absent", removed: 2 });
    expect(
      await database.sql(
        `SELECT stage_id='${id(20000)}',absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${id(20005)}';`,
      ),
    ).toBe("t|t");
    const output = await database.sql(
      `BEGIN;SET LOCAL ROLE service_role;SELECT public.fn_portable_restore_image_cleanup('{"operation":"claim"}');ROLLBACK;`,
    );
    expect(JSON.parse(output.split("\n").at(-2) ?? "null")).toMatchObject({
      state: "cleanup-claimed",
      objectId: id(20005),
    });
  });
  it("serializes competing workers without duplicate counts or lost stages", async () => {
    await database.sql(session(20000) + session(20001));
    const replies = await synchronizedSql(
      database,
      "READ COMMITTED",
      [1, 2].map(() => ({
        prepare: "",
        run: `SET LOCAL ROLE service_role;SELECT ${rpc()}`,
      })),
    );
    expect(replies.map((reply) => JSON.parse(reply))).toEqual([
      { state: "absent", removed: 1 },
      { state: "absent", removed: 1 },
    ]);
    expect(await value()).toEqual({ state: "idle", removed: 0 });
  });
  it("runs staging disposal and fenced image cleanup through the actual scheduled handler", async () => {
    await database.sql(
      session(20000) +
        session(20001, "clock_timestamp()+interval '1 hour'") +
        `INSERT INTO eb_private.portable_restore_images(stage_id,source_id,object_id,metadata) VALUES('${id(20000)}','${id(20004)}','${id(20005)}',${json({ mimeType: "image/png", byteSize: 10, width: 1, height: 1, sha256: "a".repeat(64) })});`,
    );
    const config = {
      projectReference: "a".repeat(20),
      publishableKey: "sb_publishable_" + "p".repeat(32),
      secretKey: "sb_secret_" + "s".repeat(32),
      timeoutMs: 2000,
    };
    let deleted = 0;
    const handler = createJobDispatchHandler(config, {
      now: () => performance.now(),
      wallNow: () => Date.now(),
      fetch: async (url, init) => {
        let reply: Response;
        if (
          url.endsWith("fn_portable_restore_housekeeping") ||
          url.endsWith("fn_portable_restore_image_cleanup")
        ) {
          const name = url.endsWith("fn_portable_restore_housekeeping")
            ? "fn_portable_restore_housekeeping"
            : "fn_portable_restore_image_cleanup";
          const request = (
            JSON.parse(String(init.body)) as { request: unknown }
          ).request;
          const output = await database.sql(
            `BEGIN;SET LOCAL ROLE service_role;SELECT public.${name}(${json(request)});COMMIT;`,
          );
          reply = Response.json(
            JSON.parse(output.split("\n").at(-2) ?? "null"),
          );
        } else if (init.method === "DELETE") {
          expect(url).toBe(
            `https://${config.projectReference}.supabase.co/storage/v1/object/eb-images`,
          );
          expect(JSON.parse(String(init.body))).toEqual({
            prefixes: [id(20005)],
          });
          deleted++;
          reply = Response.json([{ name: id(20005), bucket_id: "eb-images" }]);
        } else if (
          url.includes("/storage/v1/object/authenticated/eb-images/")
        ) {
          expect(deleted).toBe(1);
          reply = Response.json({ code: "NoSuchKey" }, { status: 404 });
        } else if (url.endsWith("fn_changes_prune"))
          reply = Response.json({ revisions: 0, changes: 0 });
        else if (url.endsWith("fn_backup_housekeeping"))
          reply = Response.json({
            state: "housekeeping",
            expired: { state: "downloads-expired", releasedCount: 0 },
            purge: { state: "idle" },
            retirement: { state: "idle" },
            discard: { state: "idle" },
          });
        else if (url.endsWith("fn_backup_object_cleanup"))
          reply = Response.json({ state: "cleanup-idle" });
        else {
          expect(url).toMatch(/fn_(job_claim|change_delivery_claim)$/);
          reply = Response.json({ state: "idle" });
        }
        Object.defineProperty(reply, "url", { value: url });
        return reply;
      },
    });
    const invoke = () =>
      handler(
        new Request("https://example.invalid/functions/v1/job-dispatch", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            apikey: config.secretKey,
          },
          body: "{}",
        }),
      );
    const result = await invoke();
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      protocolVersion: 4,
      restoreMaintenance: {
        state: "complete",
        purgedRows: 2,
        closedStages: 1,
        objects: "cleanup-recorded",
      },
    });
    expect(
      await database.sql(
        `SELECT absence_observed_at IS NOT NULL,claim_token IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${id(20005)}';`,
      ),
    ).toBe("t|t");
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.portable_restore_sessions WHERE id='${id(20001)}';`,
      ),
    ).toBe("1");
    expect(await (await invoke()).json()).toMatchObject({
      restoreMaintenance: {
        state: "complete",
        purgedRows: 0,
        closedStages: 0,
        objects: "cleanup-idle",
      },
    });
    expect(deleted).toBe(1);
  });
});
