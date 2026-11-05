import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  defaultBudgetGridLayout,
  defaultAccountGridLayout,
  gridLayoutsSchema,
} from "../../packages/core/src/grid-preferences.js";
import { restoreStageResultSchema } from "../../packages/core/src/restore-staging.js";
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

const layout = {
  ...defaultBudgetGridLayout(true),
  autoSizedOnce: true,
  columns: [
    { colId: "sharing", hide: true, width: 60 },
    { colId: "name", hide: false, width: 10000 },
    { colId: "iconSet", hide: true, width: 150 },
    { colId: "theme", hide: false },
  ],
};
const accountLayout = {
  ...defaultAccountGridLayout(true),
  autoSizedOnce: true,
  columns: [
    { colId: "balance", hide: true, width: 60 },
    { colId: "name", hide: false, width: 10000 },
    { colId: "description", hide: true, width: 150 },
    { colId: "type", hide: false },
  ],
};
const grids = { budgets: layout, accounts: accountLayout };
const device = {
  language: "es",
  formatLocale: "es-MX",
  theme: "system",
  gridLayouts: grids,
};
const display = {
  version: 1,
  fontScale: 1.25,
  budgetDestination: { kind: "planner" },
  gridLayouts: grids,
};

describe("archived grid layouts", () => {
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
  it("matches portable validation for exact layouts, optional widths, unknown keys and malformed input", async () => {
    const flex = defaultBudgetGridLayout(false);
    const invalidColumns = [
      null,
      {},
      [],
      layout.columns.slice(1),
      [...layout.columns, layout.columns[0]],
      [layout.columns[0], layout.columns[0], ...layout.columns.slice(2)],
      ...[
        null,
        {},
        { colId: "icon", hide: false },
        { colId: "name", hide: null },
        { colId: "name", hide: false, url: "https://example.invalid" },
        ...[null, "60", 59, 10001, 60.5].map((width) => ({
          colId: "sharing",
          hide: false,
          width,
        })),
      ].map((value) => [value, ...layout.columns.slice(1)]),
    ];
    const values = [
      {},
      grids,
      { budgets: flex },
      { accounts: defaultAccountGridLayout(false) },
      { accounts: accountLayout },
      { accounts: null },
      { accounts: layout },
      { budgets: accountLayout },
      { ...grids, accounts: { ...accountLayout, sizingMode: "flex" } },
      {
        ...grids,
        accounts: {
          ...accountLayout,
          columns: [
            accountLayout.columns[0],
            accountLayout.columns[0],
            ...accountLayout.columns.slice(2),
          ],
        },
      },
      ...[null, "60", 59, 10001, 60.5].map((width) => ({
        accounts: {
          ...accountLayout,
          columns: [
            { colId: "balance", hide: true, width },
            ...accountLayout.columns.slice(1),
          ],
        },
      })),
      ...[
        {},
        { ...accountLayout, version: 1 },
        { ...accountLayout, autoSizedOnce: null },
        { ...accountLayout, columns: [] },
        { ...accountLayout, extra: true },
      ].map((accounts) => ({ ...grids, accounts })),
      null,
      [],
      { planner: layout },
      { budgets: null },
      ...[
        {},
        { ...layout, version: 1 },
        { ...layout, sizingMode: "automatic" },
        { ...layout, autoSizedOnce: null },
        { ...layout, extra: true },
        { ...layout, sizingMode: "flex" },
        ...invalidColumns.map((columns) => ({ ...layout, columns })),
      ].map((budgets) => ({ budgets })),
    ];
    for (const value of values)
      expect(
        await database.sql(
          `SELECT eb_private.fn_grid_layouts_valid(${json(value)});`,
        ),
      ).toBe(gridLayoutsSchema.safeParse(value).success ? "t" : "f");
    expect(
      await database.sql("SELECT eb_private.fn_grid_layouts_valid(NULL);"),
    ).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_grid_layouts_valid(jsonb_set(${json(grids)},'{budgets,columns,0,width}','59.9999999999999999999'));`,
      ),
    ).toBe("f");
  });
  it("captures explicit device layouts while preserving unrelated stored choices and leaving live settings alone", async () => {
    const stored = {
      ...settings,
      display_preferences: JSON.stringify(display),
    };
    const call = (value: unknown) =>
      `eb_private.fn_personal_export_device_settings(${json(stored)},${json(value)})`;
    const result = JSON.parse(
      await database.sql(`SELECT ${call(device)};`),
    ) as { display_preferences: string };
    expect(JSON.parse(result.display_preferences)).toEqual({
      version: 1,
      budgetDestination: { kind: "planner" },
      gridLayouts: grids,
    });
    expect(
      JSON.parse(
        (
          JSON.parse(
            await database.sql(
              `SELECT ${call({ ...device, gridLayouts: {} })};`,
            ),
          ) as { display_preferences: string }
        ).display_preferences,
      ).gridLayouts,
    ).toEqual({});
    const old = { language: "en", formatLocale: "en-US", theme: "dark" };
    expect(
      JSON.parse(
        (
          JSON.parse(await database.sql(`SELECT ${call(old)};`)) as {
            display_preferences: string;
          }
        ).display_preferences,
      ),
    ).toEqual({ version: 1, budgetDestination: { kind: "planner" } });
    expect(
      JSON.parse(
        await database.sql(
          `SELECT eb_private.fn_personal_export_device_settings(${json(stored)},NULL);`,
        ),
      ),
    ).toEqual(stored);
    expect(
      await runRestoreControl(
        database,
        `${refuse(`PERFORM ${call({ ...device, gridLayouts: { budgets: { ...layout, columns: [] } } })}`, "22023", "EB_INVALID_INPUT")}SELECT display_preferences FROM public.user_settings LIMIT 1;`,
      ),
    ).toBe("{}");
  });
  it("returns validated archived layouts for explicit adoption after full projection without modifying source or destination", async () => {
    const selected = setup({
      rows: {
        "user-settings": [
          { ...settings, display_preferences: JSON.stringify(display) },
        ],
      },
    });
    const reply: unknown = JSON.parse(
      (await runRestoreControl(
        database,
        `${selected}SET LOCAL ROLE authenticated;SELECT public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}));`,
      ))!,
    );
    const parsed = restoreStageResultSchema.parse(reply);
    expect(parsed).toMatchObject({
      operation: "device-preferences",
      preferences: { fontScale: 1.25, gridLayouts: grids },
    });
    expect(
      await runRestoreControl(
        database,
        `${selected}SELECT display_preferences='{}'::jsonb FROM public.user_settings LIMIT 1;`,
      ),
    ).toBe("t");
  });
  it("keeps validators private", async () => {
    expect(
      await database.sql(
        "SELECT has_function_privilege('authenticated','eb_private.fn_grid_layouts_valid(jsonb)','EXECUTE'),has_function_privilege('service_role','eb_private.fn_grid_layouts_valid(jsonb)','EXECUTE');",
      ),
    ).toBe("f|f");
  });
});
