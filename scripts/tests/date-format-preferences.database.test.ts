import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  preferencesSchema,
  captureDevicePreferences,
} from "../../packages/core/src/localization.js";
import { restoreStageResultSchema } from "../../packages/core/src/restore-staging.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  runRestoreControl,
  settings,
  target,
} from "./portable-restore-fixture.js";
import { setup } from "./restore-publication-fixture.js";

const base = { language: "es", formatLocale: "en-US", theme: "dark" };
const display = {
  version: 1,
  dateFormat: "medium",
  fontScale: 1.25,
  budgetDestination: { kind: "calendar" },
};
const stored = { ...settings, display_preferences: JSON.stringify(display) };
const overlay = (device: unknown, value: unknown = stored) =>
  `eb_private.fn_personal_export_device_settings(${json(value)},${device === null ? "NULL" : json(device)})`;
const adoption = `public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}))`;

describe("device-only date format capture and explicit recovery adoption", () => {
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
  it.each(["short", "medium", "long"])(
    "captures and adopts %s without changing account settings",
    async (dateFormat) => {
      const device = captureDevicePreferences({
        ...base,
        dateFormat,
        fontScale: 1.5,
        budgetDestination: { kind: "calendar" },
      });
      const exported = JSON.parse(
        await database.sql(`SELECT ${overlay(device)};`),
      );
      expect(JSON.parse(exported.display_preferences)).toEqual({
        ...display,
        dateFormat,
        fontScale: 1.5,
      });
      expect(exported.date_format).toBe(stored.date_format);
      const result = restoreStageResultSchema.parse(
        JSON.parse(
          (await last(
            `${setup({ rows: { "user-settings": [exported] } })}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
          ))!,
        ),
      );
      if (result.operation !== "device-preferences" || !result.preferences)
        throw Error("Expected date format adoption");
      expect(preferencesSchema.parse(result.preferences)).toMatchObject(device);
      expect(
        await database.sql(
          "SELECT bool_and(display_preferences='{}'::jsonb AND date_format='locale') FROM public.user_settings;",
        ),
      ).toBe("t");
    },
  );
  it("retains older omission and captures the effective short default without mutating the input", async () => {
    for (const device of [null, base]) {
      const exported = JSON.parse(
        await database.sql(`SELECT ${overlay(device)};`),
      );
      expect(JSON.parse(exported.display_preferences).dateFormat).toBe(
        "medium",
      );
    }
    const exported = JSON.parse(
      await database.sql(`SELECT ${overlay(captureDevicePreferences(base))};`),
    );
    expect(JSON.parse(exported.display_preferences).dateFormat).toBe("short");
    expect(base).not.toHaveProperty("dateFormat");
    const result = restoreStageResultSchema.parse(
      JSON.parse(
        (await last(
          `${setup({ rows: { "user-settings": [settings] } })}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
        ))!,
      ),
    );
    if (result.operation !== "device-preferences" || !result.preferences)
      throw Error("Expected older preferences");
    expect(result.preferences).not.toHaveProperty("dateFormat");
  });
  it.each([null, 0, true, {}, [], "locale", "full"])(
    "rejects malformed device format %# before capture",
    async (dateFormat) => {
      const input = { ...base, dateFormat };
      expect(preferencesSchema.safeParse(input).success).toBe(false);
      expect(
        await last(
          `${refuse(`PERFORM ${overlay(input)}`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
    },
  );
  it("refuses invalid archived format rather than replacing it with a device default", async () => {
    const corrupted = {
      ...stored,
      display_preferences: JSON.stringify({ ...display, dateFormat: "full" }),
    };
    expect(
      await last(
        `${refuse(`PERFORM ${overlay(captureDevicePreferences(base), corrupted)}`, "22023", "EB_RECOVERY_INVALID")}SELECT true;`,
      ),
    ).toBe("t");
  });
  it("keeps capture, validation and adoption helpers private", async () => {
    expect(
      await database.sql(
        "SELECT bool_and(NOT has_function_privilege(role_name,signature,'EXECUTE')) FROM unnest(ARRAY['anon','authenticated','service_role']) role_name CROSS JOIN unnest(ARRAY['eb_private.fn_display_preferences_valid(jsonb)','eb_private.fn_personal_export_device_settings(jsonb,jsonb)','eb_private.fn_portable_restore_device_preferences(uuid)']) signature;",
      ),
    ).toBe("t");
  });
});
