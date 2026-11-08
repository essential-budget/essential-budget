import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  aiProviderSchema,
  requireSavedProviderPreferences,
} from "../../packages/core/src/provider-preferences.js";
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
const source = id(27000);
const preferences = {
  version: 1,
  selectedProvider: "ollama",
  models: {
    openai: { structured: "synthetic-text/v1", vision: "synthetic-vision" },
    anthropic: { structured: "synthetic-structured" },
    gemini: { imageGeneration: "synthetic-image@v1" },
    ollama: {
      structured: "synthetic/Model:latest",
      vision: "synthetic-vision",
    },
  },
};
const prepare = (value: unknown = preferences) =>
  `${stage({ "user-settings": [{ ...settings, user_id: source, provider_preferences: JSON.stringify(value) }] }, true, id(27001), source)} SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'user-settings',${json([source])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const current = `SELECT provider_preferences='{}'::jsonb FROM public.user_settings WHERE user_id='${id(1)}';`;
const valid = (value: unknown) => {
  try {
    requireSavedProviderPreferences(value);
    return true;
  } catch {
    return false;
  }
};

describe("retained provider choices without secret or capability authority", () => {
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
  it("agrees with partial provider choices, all capability roles and malformed shapes", async () => {
    const values = [
      {},
      { version: 1 },
      preferences,
      { version: 1, models: {} },
      ...aiProviderSchema.options.flatMap((selectedProvider) => [
        { version: 1, selectedProvider },
        { version: 1, models: { [selectedProvider]: {} } },
        {
          version: 1,
          selectedProvider,
          models: {
            [selectedProvider]: {
              structured: "synthetic/Model:v1",
              vision: "synthetic-vision",
              imageGeneration: "synthetic-image",
            },
          },
        },
      ]),
      null,
      [],
      { version: 2 },
      { version: "1" },
      { selectedProvider: "ollama" },
      { version: 1, selectedProvider: "unknown" },
      { version: 1, selectedProvider: "OpenAI" },
      { version: 1, selectedProvider: null },
      { version: 1, models: null },
      { version: 1, models: [] },
      { version: 1, models: { unknown: {} } },
      { version: 1, models: { ollama: null } },
      { version: 1, models: { ollama: "synthetic" } },
      ...[
        "",
        " ",
        " synthetic",
        "synthetic ",
        "synthetic model",
        null,
        1,
        false,
        [],
        {},
      ].map((structured) => ({
        version: 1,
        models: { ollama: { structured } },
      })),
    ];
    const result = await database.sql(
      `SELECT jsonb_agg(eb_private.fn_provider_preferences_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
    );
    expect(JSON.parse(result)).toEqual(values.map(valid));
    expect(
      await database.sql(
        "SELECT eb_private.fn_provider_preferences_valid(NULL);",
      ),
    ).toBe("f");
  });
  it("checks every portable identifier character without trimming, case folding or arbitrary model length quotas", async () => {
    const identifiers = [
      ...Array.from({ length: 255 }, (_, i) => String.fromCodePoint(i + 1)),
      "synthetic\n",
      "synthetic\r",
      "synthetic\r\n",
      "synthetic\u200bmodel",
      "synthetic\ufeffmodel",
      "synthetic模型",
      "synthetic/Model:tag@sha256+revision",
      "s".repeat(8193),
    ];
    const values = identifiers.map((structured) => ({
      version: 1,
      models: { ollama: { structured } },
    }));
    const result = await database.sql(
      `SELECT jsonb_agg(eb_private.fn_provider_preferences_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
    );
    expect(JSON.parse(result)).toEqual(values.map(valid));
    expect(
      await last(
        `${prepare(values.at(-1))}SELECT ${step};SELECT ${validate};SELECT (${project}->>'provider_preferences')::jsonb=${json(values.at(-1))};`,
      ),
    ).toBe("t");
  });
  it("rejects authority, credential, endpoint and cached capability fields at every object boundary", async () => {
    const fields = [
      "apiKey",
      "secret",
      "secretRef",
      "ownerId",
      "endpoint",
      "baseUrl",
      "headers",
      "capabilities",
      "configured",
      "verifiedAt",
      "enabled",
    ];
    const values = fields.flatMap((key) => [
      { version: 1, [key]: "synthetic" },
      { version: 1, models: { [key]: {} } },
      { version: 1, models: { ollama: { [key]: "synthetic" } } },
    ]);
    expect(
      await database.sql(
        `SELECT bool_and(NOT eb_private.fn_provider_preferences_valid(value)) FROM jsonb_array_elements(${json(values)}) v(value);`,
      ),
    ).toBe("t");
    for (const value of values) expect(valid(value)).toBe(false);
  });
  it("preserves exact choices through current ownership and native validation without configuring a credential", async () => {
    for (const value of [
      {},
      preferences,
      { version: 1 },
      { version: 1, selectedProvider: "gemini" },
    ])
      expect(
        await last(
          `${prepare(value)}SELECT ${step};SELECT ${validate};SELECT ${project}->>'user_id'='${id(1)}',(${project}->>'provider_preferences')::jsonb=${json(value)},(SELECT provider_preferences='{}'::jsonb FROM public.user_settings WHERE user_id='${id(1)}'),(SELECT (payload->>'provider_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target});`,
        ),
      ).toBe("t|t|t|t");
  });
  it("retains exact retries and leaves model availability unspecified", async () => {
    expect(
      await last(
        `${prepare({ version: 1, selectedProvider: "anthropic", models: { anthropic: { imageGeneration: "synthetic-unverified" } } })}SELECT set_config('synthetic.provider',${step}::text,true);SELECT ${step}=current_setting('synthetic.provider')::jsonb;`,
      ),
    ).toBe("t");
  });
  it("rejects invalid version and nested secret fields atomically while retaining staged evidence", async () => {
    for (const value of [
      { version: 2 },
      { version: 1, apiKey: "synthetic" },
      {
        version: 1,
        models: {
          ollama: {
            structured: "synthetic",
            endpoint: "https://example.invalid",
          },
        },
      },
      { version: 1, models: { gemini: { vision: null } } },
    ])
      expect(
        await last(
          `${prepare(value)}${invalid(project)}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),(SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),(SELECT (payload->>'provider_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target});`,
        ),
      ).toBe("0|0|t");
  });
  it("recomputes source semantics and exact retained choices during native validation", async () => {
    for (const corruption of [
      `payload=jsonb_set(payload,'{provider_preferences}',to_jsonb('{"version":2}'::text))`,
      `projected_payload=jsonb_set(projected_payload,'{provider_preferences}',to_jsonb('{}'::text))`,
    ])
      expect(
        await last(
          `${prepare()}SELECT ${step};UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target};${invalid(validate)}${current}`,
        ),
      ).toBe("t");
  });
  it("refuses foreign actors and rolls back a late-expired projection and cursor", async () => {
    expect(
      await last(`${prepare()}${auth(2)}${refuse(`PERFORM ${project}`, "42501", "EB_DENIED")}${auth()}
  CREATE FUNCTION pg_temp.expire_provider_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
  CREATE TRIGGER synthetic_provider_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_provider_projection();
  ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
  SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),(SELECT projection_offset=0 AND expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`),
    ).toBe("0|t");
  });
  it("keeps the validator private with a hardened invoker search path", async () => {
    expect(
      await database.sql(
        `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.fn_provider_preferences_valid(jsonb)'::regprocedure;`,
      ),
    ).toBe("t|t|f|f|f");
  });
});
