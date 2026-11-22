import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  auth,
  quote,
  runRestoreControl,
  manifest as restoreManifest,
} from "./portable-restore-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { personalExportResultSchema } from "../../packages/core/src/personal-export.js";
import { personalExportSeed as seed } from "./personal-export-fixture.js";
const request = {
  operation: "begin",
  requestId: id(51000),
  devicePreferences: null,
};
const begin = `public.fn_personal_export(${json(request)})`;
const target =
  "(current_setting('synthetic.export')::jsonb->>'exportId')::uuid";
const capture = `SET LOCAL ROLE authenticated;SELECT set_config('synthetic.export',${begin}::text,true);RESET ROLE;`;
const call = (operation: string, extra = "") =>
  `public.fn_personal_export(jsonb_build_object('operation',${quote(operation)},'exportId',${target})${extra})`;
const counts =
  "SELECT (SELECT count(*) FROM eb_private.personal_export_sessions),(SELECT count(*) FROM eb_private.personal_export_rows),(SELECT count(*) FROM eb_private.personal_export_receipts),(SELECT count(*) FROM public.object_pins);";

describe("immutable personal export capture and bounded current-user access", () => {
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
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("excludes live private block relationships from an actual personal capture", async () => {
    expect(
      await last(`${seed}INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id,reason)
        VALUES('${id(51901)}','${id(1)}','${id(2)}','manual');${capture}
        SELECT ${call("context")}->>'rowCount',
          (SELECT count(*) FROM eb_private.personal_export_rows WHERE export_id=${target} AND (entity='invitation-block' OR payload LIKE '%${id(51901)}%')),
          (SELECT count(*) FROM public.invitation_blocks WHERE id='${id(51901)}');`),
    ).toBe("13|0|1");
  });

  it("atomically captures all personal rows and image holds without changing live settings or data", async () => {
    expect(await last(`${seed}${capture}${counts}`)).toBe("1|13|1|1");
    expect(
      await last(`${seed}${capture}SELECT ${call("context")}->>'rowCount',${call("context")}->>'imageCount',${call("context")}->'contents'->>'user-settings',
      (SELECT count(*) FROM public.file_objects),(SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT bool_and(expires_at=(SELECT expires_at FROM eb_private.personal_export_sessions WHERE id=${target})) FROM public.object_pins);`),
    ).toBe("13|1|1|2|en|t");
  });
  it("replays the same capture and retains immutable rows after live data changes", async () => {
    expect(
      await last(`${seed}${capture}UPDATE public.product_records SET name='Synthetic changed' WHERE id='${id(50007)}';
      SELECT ${begin}=current_setting('synthetic.export')::jsonb,(SELECT payload::jsonb->>'name' FROM eb_private.personal_export_rows WHERE export_id=${target} AND entity='product-record'),
      (SELECT count(*) FROM eb_private.personal_export_sessions);`),
    ).toBe("t|Synthetic á🌲|1");
    expect(
      await last(
        `${seed}${capture}${refuse(`PERFORM public.fn_personal_export(${json({ ...request, devicePreferences: { language: "es", formatLocale: "es-ES", theme: "dark" } })})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}${counts}`,
      ),
    ).toBe("1|13|1|1");
  });
  it("reconstructs exact bounded fragments with matching offsets, digests and row counts", async () => {
    expect(
      await last(`${seed}${capture}DO $read$ DECLARE cursor_value jsonb:='{"row":1,"byte":0}';part jsonb;bytes bytea;all_bytes bytea:=''::bytea;offsets jsonb:='{}';total_rows bigint:=0;steps integer:=0;BEGIN
      LOOP
        part:=public.fn_personal_export(jsonb_build_object('operation','read','exportId',${target},'cursor',cursor_value,'limitBytes',137));
        bytes:=decode(part->>'bytes','base64');
        IF octet_length(bytes) NOT BETWEEN 1 AND 137 OR encode(sha256(bytes),'hex')<>part->>'sha256'
          OR (part->>'offset')::bigint<>COALESCE((offsets->>(part->>'entity'))::bigint,0)
          OR (part->>'rows')::bigint NOT BETWEEN 0 AND 256 THEN RAISE EXCEPTION 'Invalid fragment contract';END IF;
        offsets:=jsonb_set(offsets,ARRAY[part->>'entity'],to_jsonb((part->>'offset')::bigint+octet_length(bytes)));
        total_rows:=total_rows+(part->>'rows')::bigint;all_bytes:=all_bytes||bytes;steps:=steps+1;
        IF steps>1000 THEN RAISE EXCEPTION 'Unbounded test read';END IF;
        EXIT WHEN part->'next'='null'::jsonb;cursor_value:=part->'next';
      END LOOP;
      IF all_bytes IS DISTINCT FROM (SELECT convert_to(string_agg(payload,'' ORDER BY ordinal),'UTF8') FROM eb_private.personal_export_rows WHERE export_id=${target})
        OR total_rows<>13 OR steps<13 THEN RAISE EXCEPTION 'Incomplete immutable source';END IF;
      END $read$;SELECT 'complete';`),
    ).toBe("complete");
  });
  it("splits a row larger than one processing unit and bounds metadata to 256 rows", async () => {
    expect(
      await last(`${seed}UPDATE public.user_settings SET chart_preferences=jsonb_build_object('synthetic',repeat('v',4194500));${capture}
      SELECT ${call("read", `||jsonb_build_object('cursor',jsonb_build_object('row',(SELECT ordinal FROM eb_private.personal_export_rows WHERE export_id=${target} AND entity='user-settings'),'byte',0),'limitBytes',4194304)`)}->>'byteCount';`),
    ).toBe("4194304");
    expect(
      await last(`${seed}INSERT INTO public.notifications(recipient_id,kind,parameters) SELECT '${id(1)}','system','{"version":1,"message":"Synthetic notice"}'::jsonb FROM generate_series(1,300);${capture}
      SELECT ${call("read", `||jsonb_build_object('cursor',jsonb_build_object('row',(SELECT min(ordinal) FROM eb_private.personal_export_rows WHERE export_id=${target} AND entity='notification'),'byte',0),'limitBytes',4194304)`)}->>'rows';`),
    ).toBe("256");
  });
  it("rejects malformed requests and rolls back failed capture completely", async () => {
    expect(
      await last(
        `${seed}${[null, [], { ...request, actorId: id(2) }, { ...request, devicePreferences: { apiKey: "synthetic" } }].map((value) => refuse(`PERFORM public.fn_personal_export(${json(value)})`, "22023", "EB_INVALID_INPUT")).join("\n")}${counts}`,
      ),
    ).toBe("0|0|0|0");
    expect(
      await last(
        `${seed}${capture}${["0", "-1", "9007199254740992"].map((value) => refuse(`PERFORM ${call("read", `||jsonb_build_object('cursor',jsonb_build_object('row',${value},'byte',0),'limitBytes',137)`)}`, "22023", "EB_INVALID_INPUT")).join("\n")}${counts}`,
      ),
    ).toBe("1|13|1|1");
  });
  it("rejects another actor, another instance and a revoked actual session", async () => {
    expect(
      await last(
        `${seed}${capture}${auth(2)}${refuse(`PERFORM ${call("context")}`, "42501", "EB_DENIED")}${refuse(`PERFORM ${call("discard")}`, "42501", "EB_DENIED")}${counts}`,
      ),
    ).toBe("1|13|1|1");
    expect(
      await last(
        `${seed}${capture}UPDATE eb_private.identity_state SET instance_id='${id(51999)}';${refuse(`PERFORM ${call("context")}`, "42501", "EB_DENIED")}${counts}`,
      ),
    ).toBe("1|13|1|1");
    expect(
      await last(
        `${seed}${capture}DELETE FROM auth.sessions WHERE id='${id(101)}';${refuse(`PERFORM ${call("renew")}`, "42501", "EB_UNAUTHENTICATED")}${counts}`,
      ),
    ).toBe("1|13|1|1");
  });
  it("renews active image holds together and never revives expired capture", async () => {
    expect(
      await last(
        `${seed}${capture}SELECT ${call("renew")};SELECT bool_and(p.expires_at=s.expires_at) FROM public.object_pins p JOIN eb_private.personal_export_sessions s ON s.id=p.download_id;`,
      ),
    ).toBe("t");
    expect(
      await last(`${seed}${capture}UPDATE eb_private.personal_export_sessions SET captured_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour';
      ${refuse(`PERFORM ${call("renew")}`, "55000", "EB_RECOVERY_FAILED")}${refuse(`PERFORM ${call("context")}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("1|13|1|1");
  });
  it("keeps bounded disposal resumable and preserves exact admission after source removal", async () => {
    expect(
      await last(`${seed}INSERT INTO public.notifications(recipient_id,kind,parameters) SELECT '${id(1)}','system','{"version":1,"message":"Synthetic notice"}'::jsonb FROM generate_series(1,300);${capture}
      SELECT set_config('synthetic.first_purge',${call("discard")}::text,true);
      ${refuse(`PERFORM ${call("context")}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT set_config('synthetic.second_purge',${call("discard")}::text,true);SELECT set_config('synthetic.replay',${begin}::text,true);
      SELECT (current_setting('synthetic.first_purge')::jsonb)->>'state',(current_setting('synthetic.first_purge')::jsonb)->>'removed',(current_setting('synthetic.second_purge')::jsonb)->>'state',
        current_setting('synthetic.replay')::jsonb=current_setting('synthetic.export')::jsonb,(SELECT count(*) FROM eb_private.personal_export_sessions),(SELECT count(*) FROM eb_private.personal_export_receipts);`),
    ).toBe("discarding|256|absent|t|0|1");
  });
  it("allows scheduled disposal after sign-out while retaining the durable receipt", async () => {
    expect(
      await last(`${seed}${capture}UPDATE eb_private.personal_export_sessions SET captured_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour';
      DELETE FROM auth.sessions WHERE id='${id(101)}';SET LOCAL ROLE service_role;SELECT public.fn_portable_restore_housekeeping('{"limitRows":256}');RESET ROLE;${counts}`),
    ).toBe("0|0|1|0");
  });
  it("shares oldest-first housekeeping with restore staging while preserving active captures", async () => {
    expect(
      await last(`${seed}${capture}
      INSERT INTO eb_private.portable_restore_sessions(id,actor_id,instance_id,request_id,manifest,expires_at)
        VALUES('${id(51900)}','${id(1)}',(SELECT instance_id FROM eb_private.identity_state WHERE singleton),'${id(51900)}',${json(restoreManifest())},clock_timestamp()-interval '2 hours');
      UPDATE eb_private.personal_export_sessions SET captured_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour';
      SET LOCAL ROLE service_role;SELECT public.fn_portable_restore_housekeeping('{"limitRows":256}');RESET ROLE;
      SELECT set_config('synthetic.remaining',(SELECT count(*) FROM eb_private.portable_restore_sessions)||'|'||(SELECT count(*) FROM eb_private.personal_export_sessions),true);
      SET LOCAL ROLE service_role;SELECT public.fn_portable_restore_housekeeping('{"limitRows":256}');RESET ROLE;
      SELECT current_setting('synthetic.remaining'),(SELECT count(*) FROM eb_private.personal_export_sessions),(SELECT count(*) FROM public.object_pins);`),
    ).toBe("0|1|0|0");
    expect(
      await last(
        `${seed}${capture}SET LOCAL ROLE service_role;SELECT public.fn_portable_restore_housekeeping('{"limitRows":256}');RESET ROLE;${counts}`,
      ),
    ).toBe("1|13|1|1");
  });
  it("protects an otherwise unreferenced image until capture disposal releases its hold", async () => {
    expect(
      await last(`${seed}INSERT INTO public.file_objects(id,owner_user_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
      VALUES('${id(51001)}','${id(1)}','image','confirmed','image/png',repeat('c',64),100,1,1,clock_timestamp());${capture}
      ${refuse(`PERFORM public.fn_image_retire(${json({ objectId: id(51001) })})`, "P0001", "EB_FILE_IN_USE")}
      SELECT ${call("discard")};SELECT public.fn_image_retire(${json({ objectId: id(51001) })});
      SELECT state,(SELECT count(*) FROM public.object_pins) FROM public.file_objects WHERE id='${id(51001)}';`),
    ).toBe("deleting|0");
  });
  it("rolls back rows, holds and replay receipt when the session is revoked after pin insertion", async () => {
    expect(
      await last(`${seed}CREATE FUNCTION eb_fixture.expire_export_actor() RETURNS trigger LANGUAGE plpgsql AS $trigger$
      BEGIN DELETE FROM auth.sessions WHERE id='${id(101)}';RETURN NEW;END $trigger$;
      CREATE TRIGGER tr_synthetic_export_expiry AFTER INSERT ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_fixture.expire_export_actor();
      ${refuse(`PERFORM ${begin}`, "42501", "EB_UNAUTHENTICATED")}${counts}`),
    ).toBe("0|0|0|0");
  });
  it("rolls back capture when its original deadline passes after the image hold is created", async () => {
    expect(
      await last(`${seed}CREATE FUNCTION eb_fixture.short_export() RETURNS trigger LANGUAGE plpgsql AS $trigger$
      BEGIN NEW.expires_at:=clock_timestamp()+interval '500 milliseconds';RETURN NEW;END $trigger$;
      CREATE TRIGGER tr_synthetic_short_export BEFORE INSERT ON eb_private.personal_export_sessions FOR EACH ROW EXECUTE FUNCTION eb_fixture.short_export();
      CREATE FUNCTION eb_fixture.slow_export_pin() RETURNS trigger LANGUAGE plpgsql AS $trigger$
      BEGIN PERFORM pg_sleep(greatest(0,extract(epoch FROM ((SELECT expires_at FROM eb_private.personal_export_sessions WHERE id=NEW.download_id)-clock_timestamp())))::double precision+0.02);RETURN NEW;END $trigger$;
      CREATE TRIGGER tr_synthetic_slow_export_pin AFTER INSERT ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_fixture.slow_export_pin();
      ${refuse(`PERFORM ${begin}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("0|0|0|0");
  });
  it("rolls back stage and image-pin extension when renewal crosses the original deadline", async () => {
    expect(
      await last(`${seed}${capture}UPDATE eb_private.personal_export_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=${target};
      UPDATE public.object_pins SET expires_at=(SELECT expires_at FROM eb_private.personal_export_sessions WHERE id=${target}) WHERE download_id=${target};
      SELECT set_config('synthetic.original_expiry',(SELECT expires_at::text FROM eb_private.personal_export_sessions WHERE id=${target}),true);
      CREATE FUNCTION eb_fixture.slow_export_renewal() RETURNS trigger LANGUAGE plpgsql AS $trigger$
      BEGIN PERFORM pg_sleep(greatest(0,extract(epoch FROM (OLD.expires_at-clock_timestamp())))::double precision+0.02);RETURN NEW;END $trigger$;
      CREATE TRIGGER tr_synthetic_export_renewal BEFORE UPDATE OF expires_at ON eb_private.personal_export_sessions FOR EACH ROW EXECUTE FUNCTION eb_fixture.slow_export_renewal();
      ${refuse(`PERFORM ${call("renew")}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT s.expires_at=current_setting('synthetic.original_expiry')::timestamptz,bool_and(p.expires_at=s.expires_at)
        FROM eb_private.personal_export_sessions s JOIN public.object_pins p ON p.download_id=s.id GROUP BY s.expires_at;`),
    ).toBe("t|t");
  });
  it("grants only authenticated RPC execution and leaves table DML and private helpers closed", async () => {
    expect(
      await database.sql(`SELECT has_function_privilege('authenticated','public.fn_personal_export(jsonb)','EXECUTE'),has_function_privilege('service_role','public.fn_personal_export(jsonb)','EXECUTE'),has_function_privilege('anon','public.fn_personal_export(jsonb)','EXECUTE'),
      has_table_privilege('authenticated','eb_private.personal_export_rows','SELECT,INSERT,UPDATE,DELETE'),has_table_privilege('service_role','eb_private.personal_export_sessions','SELECT,INSERT,UPDATE,DELETE'),
      has_function_privilege('authenticated','eb_private.fn_personal_export_capture(jsonb)','EXECUTE');`),
    ).toBe("t|f|f|f|f|f");
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes simultaneous admission and exact replay under %s",
    async (isolation) => {
      await database.sql(
        `INSERT INTO public.user_settings(user_id) VALUES('${id(1)}') ON CONFLICT DO NOTHING;`,
      );
      const input = {
        ...request,
        requestId: id(isolation === "READ COMMITTED" ? 52000 : 52001),
      };
      const participant = {
        prepare: "",
        run: `${auth()}SET LOCAL ROLE authenticated;
      DO $race$ BEGIN PERFORM set_config('synthetic.reply',public.fn_personal_export(${json(input)})::text,true);
      EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.reply','conflict',true);END $race$;
      SELECT current_setting('synthetic.reply')`,
      };
      const replies = await synchronizedSql(database, isolation, [
        participant,
        participant,
      ]);
      const admitted = replies
        .filter((reply) => reply !== "conflict")
        .map((reply) => personalExportResultSchema.parse(JSON.parse(reply)));
      expect(admitted).toHaveLength(isolation === "READ COMMITTED" ? 2 : 1);
      if (admitted.length === 2) expect(admitted[0]).toEqual(admitted[1]);
      const saved = admitted[0]!;
      expect(
        await database.sql(
          `SELECT count(*) FROM eb_private.personal_export_receipts WHERE request_id='${input.requestId}';`,
        ),
      ).toBe("1");
      const replay = await database.sql(
        `BEGIN;${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_personal_export(${json(input)});COMMIT;`,
      );
      expect(
        personalExportResultSchema.parse(
          JSON.parse(replay.split("\n").at(-2)!),
        ),
      ).toEqual(saved);
      await database.sql(
        `BEGIN;${auth()}SET LOCAL ROLE authenticated;SELECT public.fn_personal_export(${json({ operation: "discard", exportId: saved.exportId })});COMMIT;`,
      );
    },
  );
});
