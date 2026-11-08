import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preferencesSchema } from "../../packages/core/src/localization.js";
import { restoreStageResultSchema } from "../../packages/core/src/restore-staging.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  invalid,
  runRestoreControl,
  settings,
  target,
} from "./portable-restore-fixture.js";
import { setup, personalStage } from "./restore-publication-fixture.js";

const column = {
  kind: "field",
  field: "name",
  hidden: null,
  width: 123.5,
  flex: null,
  pinned: "left",
  sort: "desc",
  sortIndex: 0,
};
const live = {
  kind: "account",
  budgetId: budget,
  accountId: account.id,
  hidden: false,
  width: 182.25,
};
const removed = { ...live, accountId: id(25001), hidden: true };
const planner = {
  version: 1,
  viewMode: "calendar",
  forecastYears: 4,
  grid: {
    sizingMode: "autoSize",
    autoSizedOnce: true,
    columns: [column, live, removed],
  },
};
const base = { language: "es", formatLocale: "es-MX", theme: "dark" };
const device = {
  ...base,
  plannerPreferences: planner,
  plannerHeaderType: 3,
  maxEventsPerDay: null,
};
const stored = {
  ...settings,
  planner_preferences: JSON.stringify({ version: 1, viewMode: "grid" }),
  planner_header_type: 2,
  max_events_per_day: 5,
};
const overlay = (value: unknown) =>
  `eb_private.fn_personal_export_device_settings(${json(stored)},${json(value)})`;
const selected = setup({
  rows: {
    "user-settings": [
      {
        ...settings,
        planner_preferences: JSON.stringify(planner),
        planner_header_type: 3,
        max_events_per_day: null,
      },
    ],
  },
  budgetRows: { account: [account] },
});
const adoption = `public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}))`;

describe("Planner device capture and explicit recovery adoption", () => {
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

  it("captures exact Planner layout and scalar choices without changing live settings", async () => {
    const result: unknown = JSON.parse(
      await database.sql(`SELECT ${overlay(device)};`),
    );
    expect(result).toEqual({
      ...stored,
      interface_language: "es",
      format_locale: "es-MX",
      appearance: "dark",
      planner_preferences: expect.any(String),
      planner_header_type: 3,
      max_events_per_day: null,
    });
    expect(
      JSON.parse(
        (result as { planner_preferences: string }).planner_preferences,
      ),
    ).toEqual(planner);
    expect(
      await database.sql(
        "SELECT bool_and(planner_preferences='{}'::jsonb) FROM public.user_settings;",
      ),
    ).toBe("t");
  });

  it("keeps old omitted choices, honors explicit reset and accepts scalar endpoints", async () => {
    const unchanged = JSON.parse(
      await database.sql(`SELECT ${overlay(base)};`),
    ) as typeof stored;
    expect(unchanged.planner_preferences).toBe(stored.planner_preferences);
    expect(unchanged.planner_header_type).toBe(2);
    expect(unchanged.max_events_per_day).toBe(5);
    const cleared = JSON.parse(
      await database.sql(
        `SELECT ${overlay({ ...base, plannerPreferences: {}, plannerHeaderType: 0, maxEventsPerDay: null })};`,
      ),
    ) as typeof stored;
    expect(cleared).toMatchObject({
      planner_preferences: "{}",
      planner_header_type: 0,
      max_events_per_day: null,
    });
    for (const plannerHeaderType of [0, 1, 2, 3, 4, 5]) {
      for (const maxEventsPerDay of [null, 1, 2147483647]) {
        const value = { ...base, plannerHeaderType, maxEventsPerDay };
        expect(preferencesSchema.safeParse(value).success).toBe(true);
        const result: unknown = JSON.parse(
          await database.sql(`SELECT ${overlay(value)};`),
        );
        expect(result).toMatchObject({
          planner_header_type: plannerHeaderType,
          max_events_per_day: maxEventsPerDay,
          planner_preferences: stored.planner_preferences,
        });
      }
    }
  });

  it("rejects malformed device input consistently and refuses exact fractions before rounding", async () => {
    for (const value of [
      { ...device, plannerPreferences: null },
      { ...device, plannerPreferences: { version: 2 } },
      {
        ...device,
        plannerPreferences: { version: 1, grid: { columns: [column, column] } },
      },
      {
        ...device,
        plannerPreferences: {
          version: 1,
          grid: { columns: [{ ...live, budgetId: undefined }] },
        },
      },
      ...[-1, 6, 1.5, "1", null].map((plannerHeaderType) => ({
        ...device,
        plannerHeaderType,
      })),
      ...[0, -1, 1.5, 2147483648, "5"].map((maxEventsPerDay) => ({
        ...device,
        maxEventsPerDay,
      })),
      { ...device, actorId: id(2) },
    ]) {
      expect(preferencesSchema.safeParse(value).success).toBe(false);
      expect(
        await last(
          `${refuse(`PERFORM ${overlay(value)}`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
    }
    for (const field of ["plannerHeaderType", "maxEventsPerDay"]) {
      expect(
        await last(
          `${refuse(`PERFORM eb_private.fn_personal_export_device_settings(${json(stored)},jsonb_set(${json(device)},'{${field}}','1.0000000000000000001'))`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
    }
  });

  it("offers remapped live and inert historical columns only after complete selected projection", async () => {
    const result = restoreStageResultSchema.parse(
      JSON.parse(
        (await last(
          `${selected}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
        ))!,
      ),
    );
    if (result.operation !== "device-preferences" || !result.preferences)
      throw new Error("Expected adoption candidate");
    expect(result.preferences).toMatchObject({
      plannerHeaderType: 3,
      maxEventsPerDay: null,
    });
    const saved = result.preferences.plannerPreferences;
    if (!saved || !("grid" in saved) || !saved.grid)
      throw new Error("Expected archived Planner grid");
    expect(saved).toMatchObject({
      version: 1,
      viewMode: "calendar",
      forecastYears: 4,
      grid: { sizingMode: "autoSize", autoSizedOnce: true },
    });
    expect(saved.grid.columns).toEqual([
      column,
      { ...live, budgetId: expect.any(String), accountId: expect.any(String) },
      {
        ...removed,
        kind: "historical-account",
        budgetId: expect.any(String),
        accountId: expect.any(String),
      },
    ]);
    const current = saved.grid.columns[1]!;
    const history = saved.grid.columns[2]!;
    if (current.kind === "field" || history.kind === "field")
      throw new Error("Expected scoped accounts");
    expect(current.budgetId).not.toBe(budget);
    expect(history.budgetId).toBe(current.budgetId);
    expect(current.accountId).not.toBe(account.id);
    expect(history.accountId).not.toBe(removed.accountId);
    expect(history.accountId).not.toBe(current.accountId);
    expect(
      await last(
        `${selected}SELECT (SELECT count(*) FROM public.accounts),(SELECT bool_and(planner_preferences='{}'::jsonb) FROM public.user_settings);`,
      ),
    ).toBe("0|t");
  });

  it("rejects corrupted projected Planner facts without changing live data", async () => {
    for (const [key, value] of [
      ["planner_preferences", "{"],
      ["planner_preferences", { version: 1 }],
      ["planner_preferences", null],
      ["planner_preferences", []],
      ["planner_preferences", JSON.stringify({ version: 2 })],
      ["planner_header_type", null],
      ["planner_header_type", 6],
      ["max_events_per_day", 0],
      ["max_events_per_day", "5"],
    ] as const) {
      expect(
        await last(
          `${selected}UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{${key}}',${json(value)}) WHERE stage_id=${personalStage} AND entity='user-settings';SET LOCAL ROLE authenticated;${invalid(adoption)}SELECT true;`,
        ),
      ).toBe("t");
    }
    expect(
      await last(
        `${selected}UPDATE eb_private.portable_restore_rows SET projected_payload=projected_payload-'max_events_per_day' WHERE stage_id=${personalStage} AND entity='user-settings';SET LOCAL ROLE authenticated;${invalid(adoption)}SELECT true;`,
      ),
    ).toBe("t");
  });

  it("keeps both helpers private with a fixed search path", async () => {
    for (const signature of [
      "fn_personal_export_device_settings(jsonb,jsonb)",
      "fn_portable_restore_device_preferences(uuid)",
    ]) {
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
    }
  });
});
