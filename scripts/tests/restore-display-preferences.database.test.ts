import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  reportIdSchema,
  requireSavedDisplayPreferences,
} from "../../packages/core/src/display-preferences.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  auth,
  invalid,
  runRestoreControl,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";
const source = id(24000);
const display = {
  version: 1,
  fontScale: 1.125,
  budgetDestination: { kind: "report", report: "receipt-prices" },
};
const prepare = (value: unknown = display) =>
  `${stage({ "user-settings": [{ ...settings, user_id: source, display_preferences: JSON.stringify(value) }] }, true, id(24001), source)}
  SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'user-settings',${json([source])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
describe("retained display choices in personal restore", () => {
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
  it("agrees with shared bounds, optional choices, supported destinations and malformed inputs", async () => {
    const values = [
      {},
      { version: 1 },
      ...["short", "medium", "long"].map((dateFormat) => ({
        version: 1,
        dateFormat,
      })),
      display,
      { version: 1, fontScale: 0.75 },
      { version: 1, fontScale: 2 },
      { version: 1, budgetDestination: { kind: "planner" } },
      { version: 1, budgetDestination: { kind: "calendar" } },
      ...reportIdSchema.options.map((report) => ({
        version: 1,
        budgetDestination: { kind: "report", report },
      })),
      null,
      [],
      { dateFormat: "short" },
      ...[null, 0, true, {}, [], "locale", "full"].map((dateFormat) => ({
        version: 1,
        dateFormat,
      })),
      { version: 2 },
      { version: "1" },
      { fontScale: 1 },
      { version: 1, fontScale: null },
      { version: 1, fontScale: "1" },
      { version: 1, fontScale: 0.749 },
      { version: 1, fontScale: 2.001 },
      { version: 1, actorId: id(1) },
      { version: 1, budgetDestination: null },
      {
        version: 1,
        budgetDestination: { kind: "url", url: "https://example.invalid" },
      },
      {
        version: 1,
        budgetDestination: { kind: "planner", report: "insights" },
      },
      { version: 1, budgetDestination: { kind: "report" } },
      {
        version: 1,
        budgetDestination: { kind: "report", report: "receipt-area" },
      },
      { version: 1, budgetDestination: { kind: "report", report: "cashflow" } },
      { version: 1, budgetDestination: { kind: "report", report: null } },
      {
        version: 1,
        budgetDestination: {
          kind: "report",
          report: "https://example.invalid",
        },
      },
    ];
    for (const value of values) {
      let valid = true;
      try {
        requireSavedDisplayPreferences(value);
      } catch {
        valid = false;
      }
      expect(
        await database.sql(
          `SELECT eb_private.fn_display_preferences_valid(${json(value)});`,
        ),
      ).toBe(valid ? "t" : "f");
    }
    expect(
      await database.sql(
        "SELECT eb_private.fn_display_preferences_valid(NULL);",
      ),
    ).toBe("f");
  });
  it("checks exact numeric boundaries before a JavaScript decode could round invalid scales", async () => {
    for (const scale of ["0.7499999999999999999", "2.0000000000000000001"])
      expect(
        await database.sql(
          `SELECT eb_private.fn_display_preferences_valid(jsonb_build_object('version',1,'fontScale','${scale}'::numeric));`,
        ),
      ).toBe("f");
  });
  it("preserves preferences through ownership remapping and native validation without replacing current settings", async () => {
    for (const value of [{}, display, { version: 1 }])
      expect(
        await last(`${prepare(value)}SELECT ${step};SELECT ${validate};SELECT
       ${project}->>'user_id'='${id(1)}',(${project}->>'display_preferences')::jsonb=${json(value)},
       (SELECT display_preferences='{}'::jsonb FROM public.user_settings WHERE user_id='${id(1)}'),
       (SELECT (payload->>'display_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target});`),
      ).toBe("t|t|t|t");
  });
  it("rejects malformed preferences atomically while retaining the original staged JSON", async () => {
    for (const value of [
      { fontScale: 1 },
      { version: 1, fontScale: 10 },
      { version: 1, token: "synthetic-private" },
    ])
      expect(
        await last(`${prepare(value)}${invalid(project)}${invalid(step)}SELECT
        (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
        (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT (payload->>'display_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target});`),
      ).toBe("0|0|t");
  });
  it("recomputes source semantics and projected choices before native validation", async () => {
    for (const corruption of [
      `payload=jsonb_set(payload,'{display_preferences}',to_jsonb('{"version":1,"fontScale":10}'::text))`,
      `projected_payload=jsonb_set(projected_payload,'{display_preferences}',to_jsonb('{}'::text))`,
    ])
      expect(
        await last(`${prepare()}SELECT ${step};UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target};${invalid(validate)}
      SELECT display_preferences FROM public.user_settings WHERE user_id='${id(1)}';`),
      ).toBe("{}");
  });
  it("requires current caller authority and rolls back the current batch after late expiry", async () => {
    expect(
      await last(`${prepare()}${auth(2)}${refuse(`PERFORM ${project}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_display_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_display_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_display_projection();
      ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
        (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`),
    ).toBe("0|t");
  });
  it("keeps the display helper private and hardened", async () => {
    expect(
      await database.sql(`SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],
      has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE')
      FROM pg_proc WHERE oid='eb_private.fn_display_preferences_valid(jsonb)'::regprocedure;`),
    ).toBe("t|t|f|f|f");
  });
});
