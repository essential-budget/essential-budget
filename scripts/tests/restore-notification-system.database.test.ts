import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemNotificationSchema } from "../../packages/core/src/notification-system.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const noticeId = id(29500);
const original =
  '{ "message": "Retained á🌲 text\\n<em>literal</em>", "version": 1.0, "title": "" }';
const notice = (parameters = original, notificationId = noticeId) => ({
  id: notificationId,
  recipient_id: id(1),
  kind: "system",
  budget_id: null,
  invitation_id: null,
  historical_budget_id: null,
  historical_invitation_id: null,
  parameters,
  read_at: account.created_at,
  actioned_at: null,
  response: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
});
const selected = (rows = [notice()]) =>
  `${stage({ notification: rows }, true)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'notification',${json([noticeId])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const current = `SELECT (SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.invitations);`;

describe("retained system notification text", () => {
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
  it("agrees on optional, empty and literal text and rejects malformed fields and actions", async () => {
    const values = [
      null,
      [],
      {},
      { version: 0 },
      { version: 1.1 },
      { version: "1" },
      { version: 1 },
      { version: 1, title: "" },
      { version: 1, message: "" },
      {
        version: 1,
        title: " á🌲 ",
        message: "\t\r\n<script>plain text</script>",
      },
      { version: 1, title: null },
      { version: 1, message: null },
      { version: 1, title: false },
      { version: 1, message: 42 },
      { version: 1, title: [] },
      { version: 1, message: {} },
      ...["actionUrl", "route", "html", "owner", "secretRef"].map((key) => ({
        version: 1,
        [key]: "https://example.invalid/",
      })),
    ];
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_notification_system_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(
      values.map((value) => systemNotificationSchema.safeParse(value).success),
    );
    expect(
      await database.sql(
        "SELECT eb_private.fn_notification_system_valid(NULL),eb_private.fn_notification_system_valid('{\"version\":1.00000000000000000001}');",
      ),
    ).toBe("f|f");
  });
  it("preserves exact source text and optional absence through native validation without live writes", async () => {
    for (const parameters of [
      original,
      '{"version":1}',
      '{"version":1,"title":"","message":""}',
    ]) {
      expect(
        await last(
          `${selected([notice(parameters)])}SELECT ${step};SELECT ${validate};SELECT ${project}->>'parameters'=${json(parameters)}#>>'{}',${validate}->>'sourceRows';`,
        ),
      ).toBe("t|2");
    }
    expect(
      await last(`${selected()}SELECT ${step};SELECT ${validate};${current}`),
    ).toBe("0|6|4|0");
  });
  it("replays the committed batch with the same receipt and unchanged source", async () => {
    expect(
      await last(
        `${selected()}SELECT set_config('synthetic.system_receipt',${step}::text,true);SELECT ${step}=current_setting('synthetic.system_receipt')::jsonb,${project}->>'parameters'=${json(original)}#>>'{}';`,
      ),
    ).toBe("t|t");
  });
  it("rejects unknown system actions atomically while retaining their source bytes for diagnosis", async () => {
    const payload =
      '{"version":1,"title":"Synthetic","actionUrl":"https://example.invalid/"}';
    expect(
      await last(
        `${selected([notice(), notice(payload, id(29501))])}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),(SELECT payload->>'parameters'=${json(payload)}#>>'{}' FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND source_key=${json([id(29501)])});`,
      ),
    ).toBe("0|0|t");
  });
  it("rechecks raw and projected payloads rather than trusting earlier validation", async () => {
    for (const column of ["payload", "projected_payload"]) {
      expect(
        await last(
          `${selected()}SELECT ${step};UPDATE eb_private.portable_restore_rows SET ${column}=jsonb_set(${column},'{parameters}',to_jsonb('{"version":1,"route":"/admin"}'::text)) WHERE stage_id=${target} AND entity='notification';${invalid(validate)}${current}`,
        ),
      ).toBe("0|6|4|0");
    }
  });
  it("refuses foreign actors and rolls back a batch if its authority expires after projection", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM ${project}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_system_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_system_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_system_projection();
      ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps the validator private, immutable and hardened", async () => {
    expect(
      await database.sql(
        "SELECT NOT prosecdef,provolatile='i',proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.fn_notification_system_valid(jsonb)'::regprocedure;",
      ),
    ).toBe("t|t|t|f|f|f");
  });
});
