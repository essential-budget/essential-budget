import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reportIdSchema } from "../../packages/core/src/display-preferences.js";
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
const base = { language: "es", formatLocale: "es-MX", theme: "dark" };
const stored = {
  ...settings,
  display_preferences: JSON.stringify({
    version: 1,
    fontScale: 1.25,
    budgetDestination: { kind: "report", report: "receipt-recap" },
  }),
};
const overlay = (value: unknown) =>
  `eb_private.fn_personal_export_device_settings(${json(stored)},${value === null ? "NULL" : json(value)})`;
const adoption = `public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}))`;

describe("Home destination device capture and recovery adoption", () => {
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
  it.each([
    { kind: "planner" },
    { kind: "calendar" },
    ...reportIdSchema.options.map((report) => ({ kind: "report", report })),
  ])(
    "captures and adopts retained destination %# without changing live settings",
    async (budgetDestination) => {
      const device = captureDevicePreferences({
        ...base,
        fontScale: 1.5,
        budgetDestination,
      });
      const exported = JSON.parse(
        await database.sql(`SELECT ${overlay(device)};`),
      );
      expect(JSON.parse(exported.display_preferences)).toEqual({
        version: 1,
        dateFormat: "short",
        fontScale: 1.5,
        budgetDestination,
      });
      const staged = setup({ rows: { "user-settings": [exported] } });
      const result = restoreStageResultSchema.parse(
        JSON.parse(
          (await last(
            `${staged}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
          ))!,
        ),
      );
      if (result.operation !== "device-preferences" || !result.preferences)
        throw new Error("Expected destination adoption");
      expect(preferencesSchema.parse(result.preferences)).toMatchObject({
        ...base,
        fontScale: 1.5,
        budgetDestination,
      });
      expect(
        await database.sql(
          "SELECT bool_and(display_preferences='{}'::jsonb) FROM public.user_settings;",
        ),
      ).toBe("t");
    },
  );
  it("preserves older omitted captures and makes the current effective default explicit", async () => {
    for (const value of [null, base]) {
      const exported = JSON.parse(
        await database.sql(`SELECT ${overlay(value)};`),
      );
      expect(
        JSON.parse(exported.display_preferences).budgetDestination,
      ).toEqual({ kind: "report", report: "receipt-recap" });
    }
    const exported = JSON.parse(
      await database.sql(`SELECT ${overlay(captureDevicePreferences(base))};`),
    );
    expect(JSON.parse(exported.display_preferences).budgetDestination).toEqual({
      kind: "planner",
    });
    const staged = setup({ rows: { "user-settings": [settings] } });
    const result = restoreStageResultSchema.parse(
      JSON.parse(
        (await last(
          `${staged}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
        ))!,
      ),
    );
    if (result.operation !== "device-preferences" || !result.preferences)
      throw new Error("Expected legacy adoption");
    expect(result.preferences).not.toHaveProperty("budgetDestination");
  });
  it.each([
    null,
    [],
    {},
    "planner",
    { kind: "report" },
    { kind: "report", report: "receipt-area" },
    { kind: "planner", report: "category" },
    { kind: "calendar", userId: "forged" },
    { kind: "report", report: "category", path: "/private" },
  ])(
    "rejects invalid or scope-bearing destination %#",
    async (budgetDestination) => {
      const device = { ...base, budgetDestination };
      expect(preferencesSchema.safeParse(device).success).toBe(false);
      expect(
        await last(
          `${refuse(`PERFORM ${overlay(device)}`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
    },
  );
});
