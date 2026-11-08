import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { auth, runRestoreControl } from "./portable-restore-fixture.js";
import {
  setup,
  personalStage,
  budgetStage,
  imageRow,
} from "./restore-publication-fixture.js";
const work = "current_setting('synthetic.image_work')::jsonb";
const descriptor = `jsonb_build_object('stageId',${personalStage},'sourceObjectId','${imageRow.id}')`;
const prepare = `public.fn_restore_image_prepare(${descriptor})`;
const confirm = `public.fn_restore_image_confirm(${descriptor}||jsonb_build_object('leaseExpiresAt',${work}->'leaseExpiresAt'))`;
const attest = `public.fn_restore_image_attest(jsonb_build_object('objectId',${work}->'objectId','metadata',${work}->'metadata'))`;
const seed =
  () => `${setup({ rows: { "file-object": [imageRow] } })}SET LOCAL ROLE authenticated;
  SELECT set_config('synthetic.image_work',${prepare}::text,true);RESET ROLE;`;
const evidence = `SET LOCAL ROLE service_role;SELECT ${attest};RESET ROLE;`;
const counts = `SELECT (SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM eb_private.portable_restore_images WHERE attested_metadata IS NOT NULL),
  (SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL);`;

describe("restore image user confirmation and trusted stored-byte evidence", () => {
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

  it("separates reservation, service evidence and current-user verification without publishing metadata", async () => {
    expect(await last(`${seed()}${counts}`)).toBe("0|0|0");
    expect(await last(`${seed()}${evidence}${counts}`)).toBe("0|1|0");
    expect(
      await last(
        `${seed()}${evidence}SET LOCAL ROLE authenticated;SELECT ${confirm};RESET ROLE;${counts}`,
      ),
    ).toBe("0|1|1");
  });
  it("keeps exact preparation, evidence and confirmation idempotent", async () => {
    expect(
      await last(`${seed()}SELECT ${prepare}=${work};${evidence}${evidence}
      SET LOCAL ROLE authenticated;SELECT set_config('synthetic.image_confirmed',${confirm}::text,true);
      SELECT ${confirm}=current_setting('synthetic.image_confirmed')::jsonb,${prepare}->>'state';`),
    ).toBe("t|image-verified");
  });
  it("requires trusted evidence before user confirmation", async () => {
    expect(
      await last(
        `${seed()}${refuse(`PERFORM ${confirm}`, "P0001", "EB_FILE_UNAVAILABLE")}${counts}`,
      ),
    ).toBe("0|0|0");
  });
  it("never allows browser roles to attest or service roles to confirm for a user", async () => {
    expect(
      await database.sql(`SELECT
      has_function_privilege('authenticated','public.fn_restore_image_prepare(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_restore_image_confirm(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_restore_image_attest(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_restore_image_attest(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_restore_image_confirm(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_restore_image_prepare(jsonb)','EXECUTE');`),
    ).toBe("t|t|f|t|f|f");
    expect(
      await last(`${seed()}SET LOCAL ROLE authenticated;
      DO $denied$ BEGIN BEGIN PERFORM ${attest};RAISE EXCEPTION 'Unexpected attestation';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $denied$;
      RESET ROLE;SET LOCAL ROLE service_role;
      DO $denied$ BEGIN BEGIN PERFORM ${confirm};RAISE EXCEPTION 'Unexpected confirmation';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $denied$;
      RESET ROLE;${counts}`),
    ).toBe("0|0|0");
  });
  it("refuses service metadata that differs from the reserved immutable object", async () => {
    expect(
      await last(`${seed()}SET LOCAL ROLE service_role;
      ${refuse(`PERFORM public.fn_restore_image_attest(jsonb_build_object('objectId',${work}->'objectId','metadata',jsonb_set(${work}->'metadata','{sha256}',${json("b".repeat(64))})))`, "22023", "EB_IMAGE_MISMATCH")}
      RESET ROLE;${counts}`),
    ).toBe("0|0|0");
  });
  it("rejects malformed or authority-bearing image requests", async () => {
    expect(
      await last(`${seed()}
      ${["NULL", "'[]'::jsonb", `${descriptor}||'{"actorId":"${id(2)}"}'`, `${descriptor}||'{"metadata":{}}'`, `jsonb_set(${descriptor},'{stageId}','"bad"')`].map((input) => refuse(`PERFORM public.fn_restore_image_prepare(${input})`, "22023", "EB_INVALID_INPUT")).join("\n")}
      ${["infinity", "2026-02-30T03:04:05.000Z", "0000-01-01T00:00:00.000Z"].map((lease) => refuse(`PERFORM public.fn_restore_image_confirm(${descriptor}||jsonb_build_object('leaseExpiresAt',${json(lease)}))`, "22023", "EB_INVALID_INPUT")).join("\n")}
      ${counts}`),
    ).toBe("0|0|0");
  });
  it("binds prepare and confirm to the current user", async () => {
    expect(
      await last(`${seed()}${evidence}${auth(2)}${refuse(`PERFORM ${prepare}`, "42501", "EB_DENIED")}
      ${refuse(`PERFORM ${confirm}`, "42501", "EB_DENIED")}${counts}`),
    ).toBe("0|1|0");
  });
  it("can retain isolated evidence after sign-out but cannot confirm or publish it", async () => {
    expect(
      await last(`${seed()}DELETE FROM auth.sessions WHERE id='${id(101)}';${evidence}
      ${refuse(`PERFORM ${confirm}`, "42501", "EB_UNAUTHENTICATED")}${counts}`),
    ).toBe("0|1|0");
  });
  it.each([
    ["member", `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`],
    [
      "identity",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}'`,
    ],
    [
      "instance",
      `UPDATE eb_private.identity_state SET instance_id='${id(49010)}'`,
    ],
  ])(
    "refuses new service evidence after %s authority changes",
    async (_label, change) => {
      expect(
        await last(
          `${seed()}${change};${refuse(`PERFORM ${attest}`, "42501", "EB_DENIED")}${counts}`,
        ),
      ).toBe("0|0|0");
    },
  );
  it("requires every selected archive to remain active for service evidence", async () => {
    expect(
      await last(`${seed()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${budgetStage};
      ${refuse(`PERFORM ${attest}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("0|0|0");
  });
  it("preserves the initial confirmation deadline when another request renews the stage group", async () => {
    expect(
      await last(`${seed()}${evidence}SELECT public.fn_restore_stage(jsonb_build_object('operation','renew','stageId',${personalStage}));
      SELECT ${confirm}->>'leaseExpiresAt'=${work}->>'leaseExpiresAt',${confirm}->>'state';`),
    ).toBe("t|image-verified");
  });
  it("refuses a caller's confirmation deadline beyond the current selected group", async () => {
    expect(
      await last(
        `${seed()}${evidence}${refuse(`PERFORM public.fn_restore_image_confirm(${descriptor}||jsonb_build_object('leaseExpiresAt',to_char((clock_timestamp()+interval '2 hours') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))`, "55000", "EB_RECOVERY_FAILED")}${counts}`,
      ),
    ).toBe("0|1|0");
  });
  it("cannot revive expired image work by renewing its staging lease", async () => {
    expect(
      await last(`${setup({ rows: { "file-object": [imageRow] } })}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds';
      SELECT set_config('synthetic.image_work',${prepare}::text,true);${evidence}
      SELECT public.fn_restore_stage(jsonb_build_object('operation','renew','stageId',${personalStage}));
      SELECT pg_sleep(greatest(0,extract(epoch FROM (${work}->>'leaseExpiresAt')::timestamptz-clock_timestamp()))::double precision+0.02);
      ${refuse(`PERFORM ${confirm}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("0|1|0");
  });
  it("rolls back confirmation when its initial deadline expires during the verification write", async () => {
    expect(
      await last(`${setup({ rows: { "file-object": [imageRow] } })}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds';
      SELECT set_config('synthetic.image_work',${prepare}::text,true);${evidence}
      SELECT public.fn_restore_stage(jsonb_build_object('operation','renew','stageId',${personalStage}));
      CREATE FUNCTION pg_temp.delay_restore_image_confirm() RETURNS trigger LANGUAGE plpgsql AS $pause$ BEGIN
        PERFORM pg_sleep(greatest(0,extract(epoch FROM (current_setting('synthetic.image_work')::jsonb->>'leaseExpiresAt')::timestamptz-clock_timestamp()))::double precision+0.02);RETURN NEW;END $pause$;
      CREATE TRIGGER synthetic_delay_image_confirm AFTER UPDATE OF verified_at ON eb_private.portable_restore_images FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_restore_image_confirm();
      ${refuse(`PERFORM ${confirm}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("0|1|0");
  });
  it("rolls back service evidence if a selected deadline passes during its write", async () => {
    expect(
      await last(`${seed()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds';
      SELECT set_config('synthetic.image_deadline',(SELECT min(expires_at)::text FROM eb_private.portable_restore_sessions),true);
      CREATE FUNCTION pg_temp.delay_restore_image_attest() RETURNS trigger LANGUAGE plpgsql AS $pause$ BEGIN
        PERFORM pg_sleep(greatest(0,extract(epoch FROM current_setting('synthetic.image_deadline')::timestamptz-clock_timestamp()))::double precision+0.02);RETURN NEW;END $pause$;
      CREATE TRIGGER synthetic_delay_image_attest AFTER UPDATE OF attested_metadata ON eb_private.portable_restore_images FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_restore_image_attest();
      ${refuse(`PERFORM ${attest}`, "55000", "EB_RECOVERY_FAILED")}${counts}`),
    ).toBe("0|0|0");
  });
  it("keeps failed and abandoned image evidence in the existing bounded cleanup path", async () => {
    expect(
      await last(`${seed()}${evidence}SELECT eb_private.fn_portable_restore_purge(${personalStage});
      ${refuse(`PERFORM ${attest}`, "42501", "EB_DENIED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_images),(SELECT count(*) FROM eb_private.portable_restore_image_cleanup),
      eb_private.fn_portable_restore_image_cleanup_allowed((${work}->>'objectId')::uuid),(SELECT count(*) FROM public.file_objects);`),
    ).toBe("0|1|t|0");
  });
});
