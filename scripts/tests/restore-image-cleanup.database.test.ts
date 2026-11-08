import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  restoreImageCleanupClaimSchema,
  restoreImageCleanupLeaseSchema,
  restoreImageCleanupFinishRequest,
  restoreImageCleanupRequestSchema,
  type RestoreImageCleanupLease,
} from "../../packages/core/src/restore-image-cleanup.js";
import { synchronizedSql } from "./database-race.js";
import { createHostedRestoreImageCleanup } from "../../packages/platform/src/server/hosted-restore-image-cleanup.js";
import { runRestoreImageCleanup } from "../../packages/platform/src/server/restore-image-cleanup-step.js";
const object = id(19000),
  stageId = id(19001);
const rpc = (input: unknown) =>
  `public.fn_portable_restore_image_cleanup(${json(input)})`;
describe("narrow service-only retired-image cleanup", () => {
  let database: DisposableDatabase;
  const value = async (input: unknown): Promise<unknown> => {
    const output = await database.sql(
      `BEGIN;SET LOCAL ROLE service_role;SELECT ${rpc(input)};COMMIT;`,
    );
    return JSON.parse(output.split("\n").at(-2) ?? "null") as unknown;
  };
  const take = async (): Promise<RestoreImageCleanupLease> => {
    const result = restoreImageCleanupClaimSchema.parse(
      await value({ operation: "claim" }),
    );
    if (result.state !== "cleanup-claimed")
      throw new Error("Expected synthetic cleanup lease");
    return restoreImageCleanupLeaseSchema.parse({
      objectId: result.objectId,
      claimToken: result.claimToken,
      claimFence: result.claimFence,
      leaseExpiresAt: result.leaseExpiresAt,
    });
  };
  const runtime = () => {
    const controller = new AbortController();
    const state = { present: true, keep: false, cancel: false, deletes: 0 };
    const config = {
      projectReference: "a".repeat(20),
      publishableKey: "sb_publishable_" + "p".repeat(32),
      secretKey: "sb_secret_" + "s".repeat(32),
      timeoutMs: 2000,
    };
    const ports = createHostedRestoreImageCleanup(
      config,
      {
        now: () => Date.now(),
        fetch: async (url, init) => {
          let body: ConstructorParameters<typeof Response>[0],
            status = 200,
            mime = "application/json";
          if (url.endsWith("/rest/v1/rpc/fn_portable_restore_image_cleanup")) {
            if (typeof init.body !== "string")
              throw new Error("Expected synthetic cleanup RPC");
            const request = restoreImageCleanupRequestSchema.parse(
              (JSON.parse(init.body) as { request: unknown }).request,
            );
            body = JSON.stringify(await value(request));
          } else if (init.method === "DELETE") {
            expect(url).toBe(
              `https://${config.projectReference}.supabase.co/storage/v1/object/eb-images`,
            );
            expect(JSON.parse(String(init.body))).toEqual({
              prefixes: [object],
            });
            state.deletes++;
            if (!state.keep) state.present = false;
            if (state.cancel) controller.abort();
            body = JSON.stringify([{ name: object, bucket_id: "eb-images" }]);
          } else {
            expect(url).toBe(
              `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-images/${object}`,
            );
            if (state.present) {
              body = new Uint8Array(10).buffer;
              mime = "image/png";
            } else {
              status = 404;
              body = JSON.stringify({ code: "NoSuchKey" });
            }
          }
          const response = new Response(body, {
            status,
            headers: { "content-type": mime },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      controller.signal,
    );
    return {
      state,
      run: () => runRestoreImageCleanup(ports, controller.signal),
    };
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
  beforeEach(async () => {
    await database.sql(
      `INSERT INTO eb_private.portable_restore_image_cleanup(object_id,stage_id) VALUES('${object}','${stageId}');`,
    );
  });
  afterEach(async () => {
    await database.sql(
      `DELETE FROM public.file_objects WHERE id='${object}';DELETE FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("grants only the strict maintenance RPC while keeping private tables and helpers inaccessible", async () => {
    expect(
      await database.sql(
        `SELECT has_function_privilege('service_role','public.fn_portable_restore_image_cleanup(jsonb)','EXECUTE'),has_table_privilege('service_role','eb_private.portable_restore_image_cleanup','SELECT,INSERT,UPDATE,DELETE'),has_function_privilege('service_role','eb_private.fn_portable_restore_image_cleanup_claim()','EXECUTE');`,
      ),
    ).toBe("t|f|f");
    for (const role of ["anon", "authenticated"]) {
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','public.fn_portable_restore_image_cleanup(jsonb)','EXECUTE');`,
        ),
      ).toBe("f");
      await expect(
        database.sql(
          `BEGIN;SET LOCAL ROLE ${role};SELECT ${rpc({ operation: "claim" })};ROLLBACK;`,
        ),
      ).rejects.toThrow("Disposable database");
    }
  });
  it("claims once and retains an exact absence receipt for later uploads", async () => {
    const lease = await take();
    expect(lease.objectId).toBe(object);
    expect(lease.claimFence).toBe(1);
    expect(await value({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    expect(
      await value(restoreImageCleanupFinishRequest(lease, true)),
    ).toMatchObject({ state: "cleanup-recorded", objectId: object });
    expect(
      await database.sql(
        `SELECT count(*),bool_and(absence_observed_at IS NOT NULL AND failures=0 AND next_run_at>clock_timestamp()+interval '59 minutes') FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("1|t");
  });
  it("bounds retries and refuses an old claim after takeover", async () => {
    const old = await take();
    await database.sql(
      `UPDATE eb_private.portable_restore_image_cleanup SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE object_id='${object}';`,
    );
    const fresh = await take();
    expect(fresh.claimFence).toBe(2);
    expect(await value(restoreImageCleanupFinishRequest(old, true))).toEqual({
      state: "lease-lost",
    });
    expect(
      await value(restoreImageCleanupFinishRequest(fresh, false)),
    ).toMatchObject({ state: "cleanup-retry", objectId: object });
    expect(
      await database.sql(
        `SELECT failures,absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("1|t");
  });
  it("refuses malformed and authority-bearing maintenance requests without claiming", async () => {
    for (const request of [
      null,
      {},
      [],
      { operation: "claim", actorId: id(1) },
      { operation: "claim", stageId },
      { operation: "delete", objectId: object },
      {
        operation: "finish",
        objectId: object,
        claimToken: id(19002),
        claimFence: 0,
        absent: true,
      },
      {
        operation: "finish",
        objectId: object,
        claimToken: id(19002),
        claimFence: 1,
        absent: "true",
      },
    ]) {
      await database.sql(
        `BEGIN;SET LOCAL ROLE service_role;${refuse(`PERFORM ${rpc(request)}`, "22023", "EB_RECOVERY_INVALID")}ROLLBACK;`,
      );
    }
    expect(
      await database.sql(
        `SELECT claim_fence,claim_token IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("0|t");
  });
  it("does not claim a previously published live image", async () => {
    await database.sql(`DELETE FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';
   INSERT INTO public.file_objects(id,owner_user_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES('${object}','${id(1)}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp());
   INSERT INTO eb_private.portable_restore_image_cleanup(object_id,stage_id) VALUES('${object}','${stageId}');`);
    expect(await value({ operation: "claim" })).toEqual({
      state: "cleanup-idle",
    });
    expect(
      await database.sql(
        `SELECT count(*) FROM public.file_objects WHERE id='${object}';`,
      ),
    ).toBe("1");
  });
  it("rolls back a claimed identity when expiry is reached at service handoff", async () => {
    const output = await database.sql(`BEGIN;
   ALTER FUNCTION eb_private.fn_portable_restore_image_cleanup_claim() RENAME TO synthetic_original_image_claim;
   CREATE FUNCTION eb_private.fn_portable_restore_image_cleanup_claim() RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $late$ DECLARE result jsonb;BEGIN
    result:=eb_private.synthetic_original_image_claim();RETURN jsonb_set(result,'{leaseExpiresAt}',to_jsonb(to_char(clock_timestamp()-interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));END $late$;
   SET LOCAL ROLE service_role;SELECT ${rpc({ operation: "claim" })};RESET ROLE;
   SELECT claim_token IS NULL,claim_fence FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';ROLLBACK;`);
    expect(output.split("\n").at(-2)).toBe("t|0");
    expect(output).toContain('"state": "lease-lost"');
  });
  it("preserves unrelated internal errors instead of falsely reporting a lost lease", async () => {
    await database.sql(`BEGIN;CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_image_cleanup_claim() RETURNS jsonb LANGUAGE plpgsql AS $error$ BEGIN RAISE EXCEPTION 'Synthetic cleanup failure' USING ERRCODE='55000';END $error$;
   SET LOCAL ROLE service_role;${refuse(`PERFORM ${rpc({ operation: "claim" })}`, "55000", "Synthetic cleanup failure")}ROLLBACK;`);
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes duplicate service claims under %s",
    async (isolation) => {
      const run = `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.result',${rpc({ operation: "claim" })}->>'state',true);
   EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.result','conflict',true);END $race$;SELECT current_setting('synthetic.result')`;
      const results = await synchronizedSql(database, isolation, [
        { prepare: "", run },
        { prepare: "", run },
      ]);
      expect(results.sort()).toEqual(
        isolation === "READ COMMITTED"
          ? ["cleanup-claimed", "cleanup-idle"]
          : ["cleanup-claimed", "conflict"],
      );
    },
  );
  it("cleans an actual SQL claim and a later upload while retaining its permanent identity", async () => {
    const worker = runtime();
    expect((await worker.run()).state).toBe("cleanup-recorded");
    expect(worker.state.present).toBe(false);
    worker.state.present = true;
    await database.sql(
      `UPDATE eb_private.portable_restore_image_cleanup SET next_run_at=clock_timestamp()-interval '1 second' WHERE object_id='${object}';`,
    );
    expect((await worker.run()).state).toBe("cleanup-recorded");
    expect(worker.state.deletes).toBe(2);
    expect(worker.state.present).toBe(false);
    expect(
      await database.sql(
        `SELECT count(*),max(claim_fence),bool_and(absence_observed_at IS NOT NULL) FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("1|2|t");
  });
  it("records retry when deletion replies successfully but stored bytes remain", async () => {
    const worker = runtime();
    worker.state.keep = true;
    expect((await worker.run()).state).toBe("cleanup-retry");
    expect(worker.state.present).toBe(true);
    expect(
      await database.sql(
        `SELECT failures,absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("1|t");
  });
  it("keeps cancellation uncertain and resumes its expired SQL claim for late bytes", async () => {
    const worker = runtime();
    worker.state.cancel = true;
    expect(await worker.run()).toEqual({ state: "interrupted" });
    expect(
      await database.sql(
        `SELECT claim_token IS NOT NULL,absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("t|t");
    await database.sql(
      `UPDATE eb_private.portable_restore_image_cleanup SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE object_id='${object}';`,
    );
    const resumed = runtime();
    expect((await resumed.run()).state).toBe("cleanup-recorded");
    expect(resumed.state.present).toBe(false);
    expect(
      await database.sql(
        `SELECT claim_fence FROM eb_private.portable_restore_image_cleanup WHERE object_id='${object}';`,
      ),
    ).toBe("2");
  });
});
