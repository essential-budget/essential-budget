import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const source = id(17000);
const metadata = {
  mimeType: "image/png",
  sha256: "a".repeat(64),
  byteSize: 100,
  width: 5,
  height: 5,
};
const file = {
  id: source,
  owner_user_id: null,
  budget_id: budget,
  kind: "image",
  state: "confirmed",
  mime_type: metadata.mimeType,
  sha256: metadata.sha256,
  byte_size: "100",
  width: 5,
  height: 5,
  created_at: account.created_at,
  confirmed_at: account.updated_at,
};
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});
 SELECT eb_private.fn_portable_restore_actor_map(${target});SELECT eb_private.fn_portable_restore_project_step(${target},0);`;
const staged = stage({ "file-object": [file] }) + prepare;
const context = `eb_private.fn_portable_restore_image_context(${target},'${source}')`;
const reserve = `eb_private.fn_portable_restore_image_reserve(${target},'${source}')`;
const verify = `eb_private.fn_portable_restore_image_verify(${target},'${source}',${json(metadata)})`;
const complete = `eb_private.fn_portable_restore_images_complete(${target})`;
const object = `(SELECT destination_id FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='file-object')`;
const remembered = "current_setting('synthetic.image')::uuid";
const retire = `SELECT ${reserve};SELECT set_config('synthetic.image',${object}::text,true);SELECT eb_private.fn_portable_restore_purge(${target},false);`;
const claim = "eb_private.fn_portable_restore_image_cleanup_claim()";
const take = `SELECT set_config('synthetic.claim',${claim}::text,true);`;
const lease = "current_setting('synthetic.claim')::jsonb";
const finish = (absent = true) =>
  `eb_private.fn_portable_restore_image_cleanup_finish((${lease}->>'objectId')::uuid,(${lease}->>'claimToken')::uuid,(${lease}->>'claimFence')::bigint,${absent})`;
const nativeInsert = `INSERT INTO public.file_objects SELECT r.* FROM eb_private.portable_restore_rows s CROSS JOIN LATERAL jsonb_populate_record(NULL::public.file_objects,s.projected_payload) r WHERE s.stage_id=${target} AND s.entity='file-object';`;

describe("private restored image reservations and permanent cleanup identities", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it.each([false, true])(
    "reserves only private bytes for a projected image; personal=%s",
    async (personal) => {
      const rows = stage(
        {
          "file-object": [
            personal
              ? { ...file, budget_id: null, owner_user_id: id(1) }
              : file,
          ],
        },
        personal,
      );
      expect(
        await last(`${rows}${prepare}SELECT ${reserve};SELECT ${reserve}->>'state',${reserve}->'metadata'=${json(metadata)},
      (SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM eb_private.portable_restore_images);`),
      ).toBe("image-reserved|t|0|1");
    },
  );
  it("replays exact verification without moving its original receipt or publishing metadata", async () => {
    expect(
      await last(`${staged}SELECT ${reserve};SELECT ${verify};SELECT set_config('synthetic.verified',(SELECT verified_at::text FROM eb_private.portable_restore_images),true);
      SELECT ${verify}->>'state',${reserve}->>'state',${complete}->>'images',
      (SELECT verified_at::text=current_setting('synthetic.verified') FROM eb_private.portable_restore_images),(SELECT count(*) FROM public.file_objects);`),
    ).toBe("image-verified|image-verified|1|t|0");
  });
  it("requires a reservation before attesting and every image before completion", async () => {
    expect(
      await last(
        `${staged}${invalid(verify)}${invalid(complete)}SELECT ${reserve};${invalid(complete)}SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL;`,
      ),
    ).toBe("0");
  });
  it.each([
    { sha256: "b".repeat(64) },
    { byteSize: 101 },
    { width: 6 },
    { height: 6 },
    { mimeType: "image/jpeg" },
  ])("rejects a different actual image field: %j", async (change) => {
    expect(
      await last(`${staged}SELECT ${reserve};${refuse(`PERFORM eb_private.fn_portable_restore_image_verify(${target},'${source}',${json({ ...metadata, ...change })})`, "22023", "EB_IMAGE_MISMATCH")}
      SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL;`),
    ).toBe("0");
  });
  it.each([
    { extra: true },
    { byteSize: 2097153 },
    { width: 16385 },
    { width: 8192, height: 8192 },
  ])("rejects invalid verification metadata: %j", async (change) => {
    expect(
      await last(`${staged}SELECT ${reserve};${refuse(`PERFORM eb_private.fn_portable_restore_image_verify(${target},'${source}',${json({ ...metadata, ...change })})`, "22023", "EB_INVALID_IMAGE")}
      SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL;`),
    ).toBe("0");
  });
  it("refuses incomplete projection and unselected source IDs", async () => {
    expect(
      await last(`${stage({ "file-object": [file] })}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);${invalid(context)}${prepare}
      ${invalid(`eb_private.fn_portable_restore_image_context(${target},'${id(17001)}')`)}SELECT count(*) FROM eb_private.portable_restore_images;`),
    ).toBe("0");
  });
  it.each([
    "projected_payload=jsonb_set(projected_payload,'{sha256}',to_jsonb(repeat('b',64)))",
    "projected_key='[]'::jsonb",
  ])("rejects altered projected image data: %s", async (change) => {
    expect(
      await last(
        `${staged}UPDATE eb_private.portable_restore_rows SET ${change} WHERE entity='file-object';${invalid(reserve)}SELECT count(*) FROM eb_private.portable_restore_images;`,
      ),
    ).toBe("0");
  });
  it.each([
    "metadata=jsonb_set(metadata,'{sha256}',to_jsonb(repeat('b',64)))",
    `object_id='${id(17002)}'`,
  ])("rejects changed durable image bindings: %s", async (change) => {
    expect(
      await last(
        `${staged}SELECT ${reserve};UPDATE eb_private.portable_restore_images SET ${change};${invalid(reserve)}${invalid(verify)}${invalid(complete)}SELECT count(*) FROM public.file_objects;`,
      ),
    ).toBe("0");
  });
  it("refuses pending and non-image source metadata", async () => {
    expect(
      await last(
        `${stage({ "file-object": [{ ...file, state: "pending", confirmed_at: null }] })}${prepare}${invalid(reserve)}SELECT count(*) FROM eb_private.portable_restore_images;`,
      ),
    ).toBe("0");
    expect(
      await last(
        `${stage({ "file-object": [{ ...file, kind: "archive-part", mime_type: "application/octet-stream", width: null, height: null }] })}${prepare}${invalid(reserve)}SELECT count(*) FROM eb_private.portable_restore_images;`,
      ),
    ).toBe("0");
  });
  it("rejects another actor and expired selected authority", async () => {
    expect(
      await last(`${staged}${auth(2)}${refuse(`PERFORM ${reserve}`, "42501", "EB_DENIED")}${auth()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second';
      ${refuse(`PERFORM ${reserve}`, "55000", "EB_RECOVERY_FAILED")}SELECT count(*) FROM eb_private.portable_restore_images;`),
    ).toBe("0");
  });
  it.each(["INSERT", "UPDATE"])(
    "rolls back a late lease loss during image %s",
    async (operation) => {
      expect(
        await last(`${staged}${operation === "UPDATE" ? `SELECT ${reserve};` : ""}
      CREATE FUNCTION eb_private.synthetic_image_expire() RETURNS trigger LANGUAGE plpgsql AS $expiry$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second';RETURN NEW;END $expiry$;
      CREATE TRIGGER synthetic_image_expire AFTER ${operation} ON eb_private.portable_restore_images FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_image_expire();
      ${refuse(`PERFORM ${operation === "INSERT" ? reserve : verify}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
      ).toBe("0|t");
    },
  );
  it("does not disturb normal pending image upload intents", async () => {
    expect(
      await last(
        `SELECT public.fn_image_prepare(${json({ requestId: id(17003), scope: { kind: "personal" }, metadata })})->'metadata'=${json(metadata)},(SELECT count(*) FROM eb_private.portable_restore_images);`,
      ),
    ).toBe("t|0");
  });
  it("blocks ordinary pending uploads at a reserved identity and permits rollback-only exact native trials", async () => {
    expect(
      await last(`${staged}SELECT ${reserve};
      ${refuse(`INSERT INTO public.file_objects(id,owner_user_id,kind,mime_type,sha256,byte_size,width,height) VALUES(${object},'${id(1)}','image','image/png',repeat('a',64),100,5,5)`, "40001", "EB_CONFLICT")}
      SELECT eb_private.fn_portable_restore_validate_financial(${target})->>'state',(SELECT count(*) FROM public.file_objects);`),
    ).toBe("native-validated|0");
  });
  it("refuses a live identity occupied after projection before reservation", async () => {
    expect(
      await last(
        `${staged}${nativeInsert}${refuse(`PERFORM ${reserve}`, "40001", "EB_CONFLICT")}SELECT count(*) FROM eb_private.portable_restore_images;`,
      ),
    ).toBe("0");
  });
  it("keeps late-upload identities after the stage and all image reservations are purged", async () => {
    expect(
      await last(`${staged}${retire}SELECT (SELECT count(*) FROM eb_private.portable_restore_sessions),(SELECT count(*) FROM eb_private.portable_restore_images),
      (SELECT count(*) FROM eb_private.portable_restore_image_cleanup),eb_private.fn_portable_restore_image_cleanup_allowed(${remembered}),${claim}->>'state';`),
    ).toBe("0|0|1|t|cleanup-claimed");
  });
  it("never reuses retired identities even after absent cleanup is acknowledged", async () => {
    expect(
      await last(`${staged}${retire}${take}SELECT ${finish()};
      ${refuse(`INSERT INTO public.file_objects(id,owner_user_id,kind,mime_type,sha256,byte_size,width,height) VALUES(${remembered},'${id(1)}','image','image/png',repeat('a',64),100,5,5)`, "40001", "EB_CONFLICT")}
      SELECT count(*) FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("1");
  });
  it("keeps published images protected when private restore staging is removed", async () => {
    expect(
      await last(`${staged}SELECT ${reserve};SELECT ${verify};${nativeInsert}SELECT set_config('synthetic.image',${object}::text,true);
      SELECT eb_private.fn_portable_restore_purge(${target},false);SELECT eb_private.fn_portable_restore_image_cleanup_allowed(${remembered}),${claim}->>'state',(SELECT count(*) FROM public.file_objects);`),
    ).toBe("f|cleanup-idle|1");
  });
  it("refuses new reservations that reuse a cleanup identity", async () => {
    expect(
      await last(`${staged}INSERT INTO eb_private.portable_restore_image_cleanup(object_id,stage_id) VALUES(${object},${target});
      ${refuse(`PERFORM ${reserve}`, "40001", "EB_CONFLICT")}SELECT count(*) FROM eb_private.portable_restore_images;`),
    ).toBe("0");
  });
  it("refuses cleanup of active reservations even if a cleanup record exists", async () => {
    expect(
      await last(`${staged}SELECT ${reserve};INSERT INTO eb_private.portable_restore_image_cleanup(object_id,stage_id) VALUES(${object},${target});
      SELECT eb_private.fn_portable_restore_image_cleanup_allowed(${object}),${claim}->>'state';`),
    ).toBe("f|cleanup-idle");
  });
  it("retains absence receipts and resweeps a possible late upload after an hour", async () => {
    expect(
      await last(`${staged}${retire}${take}SELECT ${finish()};SELECT (SELECT count(*) FROM eb_private.portable_restore_image_cleanup),
      (SELECT failures=0 AND absence_observed_at IS NOT NULL AND next_run_at>=clock_timestamp()+interval '59 minutes' FROM eb_private.portable_restore_image_cleanup),${claim}->>'state';`),
    ).toBe("1|t|cleanup-idle");
    expect(
      await last(
        `${staged}${retire}${take}SELECT ${finish()};UPDATE eb_private.portable_restore_image_cleanup SET next_run_at=clock_timestamp()-interval '1 second';SELECT ${claim}->>'claimFence';`,
      ),
    ).toBe("2");
  });
  it("fences stale and expired cleanup completions", async () => {
    expect(
      await last(`${staged}${retire}${take}UPDATE eb_private.portable_restore_image_cleanup SET lease_expires_at=clock_timestamp()-interval '1 second';
      SELECT ${claim};SELECT ${finish()}->>'state',(SELECT claim_fence FROM eb_private.portable_restore_image_cleanup),(SELECT absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup);`),
    ).toBe("lease-lost|2|t");
  });
  it("bounds retries without dropping the late-upload record", async () => {
    expect(
      await last(
        `${staged}${retire}${take}SELECT ${finish(false)};SELECT failures,next_run_at>=clock_timestamp()+interval '29 seconds',absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup;`,
      ),
    ).toBe("1|t|t");
    expect(
      await last(`${staged}${retire}UPDATE eb_private.portable_restore_image_cleanup SET failures=8;${take}SELECT ${finish(false)};
      SELECT failures,next_run_at<=clock_timestamp()+interval '5 minutes' FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("8|t");
  });
  it("rejects malformed cleanup acknowledgments and exhausted fences", async () => {
    expect(
      await last(`${staged}${retire}${invalid(`eb_private.fn_portable_restore_image_cleanup_finish(${remembered},NULL,1,true)`)}
      UPDATE eb_private.portable_restore_image_cleanup SET claim_fence=9007199254740991;${refuse(`PERFORM ${claim}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT claim_token IS NULL FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("t");
  });
  it("rechecks live protection before accepting a cleanup finish", async () => {
    expect(
      await last(`${staged}SELECT ${reserve};${nativeInsert}SELECT set_config('synthetic.image',${object}::text,true);SELECT eb_private.fn_portable_restore_purge(${target},false);
      UPDATE eb_private.portable_restore_image_cleanup SET claim_token='${id(17004)}',claim_fence=1,lease_expires_at=clock_timestamp()+interval '30 seconds';
      SELECT eb_private.fn_portable_restore_image_cleanup_finish(${remembered},'${id(17004)}',1,true)->>'state',
      (SELECT absence_observed_at IS NULL FROM eb_private.portable_restore_image_cleanup);`),
    ).toBe("cleanup-blocked|t");
  });
  it("purges at most 256 private records per call and records each removed upload", async () => {
    expect(
      await last(`${staged}INSERT INTO eb_private.portable_restore_images(stage_id,source_id,object_id,metadata)
      SELECT ${target},public.fn_uuid_v7(),public.fn_uuid_v7(),${json(metadata)} FROM generate_series(1,300);
      DO $bounded$ DECLARE result jsonb;BEGIN result:=eb_private.fn_portable_restore_purge(${target},false);
        IF result->>'removed'<>'256' OR (SELECT count(*) FROM eb_private.portable_restore_images)<>44 THEN RAISE EXCEPTION 'Synthetic purge exceeded its bound';END IF;
        PERFORM eb_private.fn_portable_restore_purge(${target},true);END $bounded$;
      SELECT count(*) FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("300");
  });
  it("denies all direct client and service table access and helper execution", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(
        await database.sql(`SELECT bool_or(has_table_privilege('${role}',c.oid,'SELECT,INSERT,UPDATE,DELETE')) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='eb_private' AND c.relname IN ('portable_restore_images','portable_restore_image_cleanup');`),
      ).toBe("f");
      expect(
        await database.sql(`SELECT bool_or(has_function_privilege('${role}',p.oid,'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='eb_private' AND (p.proname LIKE 'fn_portable_restore_image%' OR p.proname='fn_guard_restore_image_identity');`),
      ).toBe("f");
    }
  });
  it("requires all selected image receipts and the shortest selected lease", async () => {
    const first = "current_setting('synthetic.first')::uuid";
    expect(
      await last(`${stage({ "file-object": [file] })}
      SELECT set_config('synthetic.first',${target}::text,true);
      ${stage({}, true, id(17010))}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${first}]);
      SELECT eb_private.fn_portable_restore_project_step(${first},0);
      SELECT eb_private.fn_portable_restore_project_step(${target},0);
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '5 minutes' WHERE id=${first};
      SELECT eb_private.fn_portable_restore_image_reserve(${first},'${source}');${invalid(complete)}
      SELECT eb_private.fn_portable_restore_image_verify(${first},'${source}',${json(metadata)});
      SELECT set_config('synthetic.completed',(${complete}->>'images'),true);
      DO $lease$ BEGIN IF (eb_private.fn_portable_restore_image_context(${first},'${source}')->>'leaseExpiresAt')::timestamptz>(SELECT expires_at FROM eb_private.portable_restore_sessions WHERE id=${first}) THEN RAISE EXCEPTION 'Synthetic image lease outlived selection';END IF;END $lease$;
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${first};
      ${refuse(`PERFORM ${complete}`, "55000", "EB_RECOVERY_FAILED")}SELECT current_setting('synthetic.completed'),(SELECT count(*) FROM public.file_objects);`),
    ).toBe("1|0");
  });
  it("requires a complete projected stage even when it contains no images", async () => {
    expect(
      await last(`${stage()}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);${invalid(complete)}${prepare}
      SELECT ${complete}->>'images';`),
    ).toBe("0");
  });
  it("rolls back an expired cleanup claim before returning it", async () => {
    expect(
      await last(`${staged}${retire}
      CREATE FUNCTION eb_private.synthetic_cleanup_expire() RETURNS trigger LANGUAGE plpgsql AS $expiry$ BEGIN NEW.lease_expires_at:=clock_timestamp()-interval '1 second';RETURN NEW;END $expiry$;
      CREATE TRIGGER synthetic_cleanup_expire BEFORE UPDATE ON eb_private.portable_restore_image_cleanup FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_cleanup_expire();
      ${refuse(`PERFORM ${claim}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT claim_token IS NULL,claim_fence FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("t|0");
  });
  it("rolls back a cleanup receipt if the lease expires while recording it", async () => {
    expect(
      await last(`${staged}${retire}${take}
      CREATE FUNCTION eb_private.synthetic_cleanup_delay() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN IF NEW.claim_token IS NULL THEN PERFORM pg_sleep(0.15);END IF;RETURN NEW;END $delay$;
      CREATE TRIGGER synthetic_cleanup_delay BEFORE UPDATE ON eb_private.portable_restore_image_cleanup FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_cleanup_delay();
      UPDATE eb_private.portable_restore_image_cleanup SET lease_expires_at=clock_timestamp()+interval '0.1 seconds';
      ${refuse(`PERFORM ${finish()}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT claim_token IS NOT NULL,absence_observed_at IS NULL,failures FROM eb_private.portable_restore_image_cleanup;`),
    ).toBe("t|t|0");
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes competing cleanup claims under %s",
    async (isolation) => {
      await database.sql(`BEGIN;${auth()}${staged}${retire}COMMIT;`);
      try {
        const participant = {
          prepare: "",
          run: `DO $race$ BEGIN PERFORM set_config('synthetic.result',${claim}->>'state',true);
        EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.result','conflict',true);END $race$;
        SELECT current_setting('synthetic.result')`,
        };
        const result = await synchronizedSql(database, isolation, [
          participant,
          participant,
        ]);
        expect(result.sort()).toEqual(
          isolation === "READ COMMITTED"
            ? ["cleanup-claimed", "cleanup-idle"]
            : ["cleanup-claimed", "conflict"],
        );
        expect(
          await database.sql(
            "SELECT count(*),max(claim_fence) FROM eb_private.portable_restore_image_cleanup;",
          ),
        ).toBe("1|1");
      } finally {
        await database.sql(
          "DELETE FROM eb_private.portable_restore_image_cleanup;",
        );
      }
    },
  );
  it("resumes a committed reservation from independent database connections", async () => {
    const output = await database.sql(
      `BEGIN;${auth()}${staged}SELECT ${reserve};SELECT ${target};COMMIT;`,
    );
    const stageId = output.split("\n").at(-2);
    if (!stageId || !/^[a-f0-9-]{36}$/.test(stageId))
      throw new Error("Missing synthetic image stage");
    try {
      const replay = await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_image_reserve('${stageId}','${source}')->>'state';COMMIT;`,
      );
      expect(replay.split("\n").at(-2)).toBe("image-reserved");
      await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_image_verify('${stageId}','${source}',${json(metadata)});COMMIT;`,
      );
      const receipt = await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_image_reserve('${stageId}','${source}')->>'state',eb_private.fn_portable_restore_images_complete('${stageId}')->>'images';COMMIT;`,
      );
      expect(receipt.split("\n").at(-2)).toBe("image-verified|1");
    } finally {
      await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge('${stageId}',false);DELETE FROM eb_private.portable_restore_image_cleanup WHERE stage_id='${stageId}';COMMIT;`,
      );
    }
  });
});
