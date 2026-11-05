import { describe, expect, it } from "vitest";
import {
  budgetGridLayoutSchema,
  accountGridLayoutSchema,
  defaultAccountGridLayout,
  reorderAccountGridColumns,
  resizeAccountGrid,
  captureAccountGridLayout,
  defaultBudgetGridLayout,
  gridLayoutsSchema,
  reorderBudgetGridColumns,
  resizeBudgetGrid,
} from "../src/grid-preferences.js";
import { preferencesSchema } from "../src/localization.js";
import { requireSavedDisplayPreferences } from "../src/display-preferences.js";

describe("portable budget grid layouts", () => {
  const flex = defaultBudgetGridLayout(false);
  const fixed = {
    ...defaultBudgetGridLayout(true),
    autoSizedOnce: true,
    columns: [
      { colId: "sharing", hide: true, width: 60 },
      { colId: "name", hide: false, width: 10000 },
      { colId: "iconSet", hide: true, width: 150 },
      { colId: "theme", hide: false },
    ],
  };
  it("retains mobile/desktop defaults, column order, hidden columns and fixed widths without input mutation", () => {
    expect(flex.sizingMode).toBe("flex");
    expect(defaultBudgetGridLayout(true).sizingMode).toBe("autoSize");
    expect(flex.columns.map((c) => c.colId)).toEqual([
      "name",
      "theme",
      "iconSet",
      "sharing",
    ]);
    for (const value of [
      flex,
      fixed,
      { ...flex, columns: flex.columns.map((c) => ({ ...c, hide: true })) },
    ]) {
      const before = JSON.stringify(value);
      const parsed = budgetGridLayoutSchema.parse(value);
      expect(parsed).toEqual(value);
      expect(parsed.columns).not.toBe(value.columns);
      expect(JSON.stringify(value)).toBe(before);
    }
    const gridLayouts = { budgets: fixed };
    expect(gridLayoutsSchema.parse({})).toEqual({});
    expect(requireSavedDisplayPreferences({ version: 1, gridLayouts })).toEqual(
      { version: 1, gridLayouts },
    );
    const device = {
      language: "es",
      formatLocale: "es-MX",
      theme: "system",
      gridLayouts,
    };
    expect(preferencesSchema.parse(device)).toEqual(device);
  });
  it("rejects malformed, unknown, duplicated and unsafe layout data", () => {
    const invalid = [
      null,
      [],
      {},
      { ...flex, version: 1 },
      { ...flex, version: 3 },
      { ...flex, sizingMode: "automatic" },
      { ...flex, autoSizedOnce: 1 },
      { ...flex, actorId: "synthetic" },
      { ...flex, columns: flex.columns.slice(1) },
      { ...flex, columns: [...flex.columns, flex.columns[0]] },
      {
        ...flex,
        columns: [flex.columns[0], flex.columns[0], ...flex.columns.slice(2)],
      },
      ...[null, "icon", "url"].map((colId) => ({
        ...flex,
        columns: [{ colId, hide: false }, ...flex.columns.slice(1)],
      })),
      ...[null, "false", 0].map((hide) => ({
        ...flex,
        columns: [{ colId: "name", hide }, ...flex.columns.slice(1)],
      })),
      ...[null, 59, 10001, NaN, Infinity, 60.1, "60"].map((width) => ({
        ...fixed,
        columns: [
          { colId: "sharing", hide: false, width },
          ...fixed.columns.slice(1),
        ],
      })),
      {
        ...flex,
        columns: [{ ...flex.columns[0], width: 100 }, ...flex.columns.slice(1)],
      },
    ];
    for (const value of invalid)
      expect(budgetGridLayoutSchema.safeParse(value).success).toBe(false);
    for (const value of [
      null,
      { planner: flex },
      { budgets: null },
      { budgets: { ...flex, secret: "private" } },
    ])
      expect(gridLayoutsSchema.safeParse(value).success).toBe(false);
  });
  it("moves columns both ways and ignores invalid drag indices without changing caller state", () => {
    expect(
      reorderBudgetGridColumns(flex, 0, 3).columns.map((c) => c.colId),
    ).toEqual(["theme", "iconSet", "sharing", "name"]);
    expect(
      reorderBudgetGridColumns(flex, 3, 0).columns.map((c) => c.colId),
    ).toEqual(["sharing", "name", "theme", "iconSet"]);
    for (const [from, to] of [
      [0, 0],
      [-1, 0],
      [0, -1],
      [4, 0],
      [0, 4],
      [NaN, 0],
      [0, 0.5],
    ])
      expect(reorderBudgetGridColumns(flex, from!, to!)).toEqual(flex);
    expect(flex).toEqual(defaultBudgetGridLayout(false));
  });
  it("drops fixed widths on mode changes and requires fresh auto-size", () => {
    const parsed = budgetGridLayoutSchema.parse(fixed);
    const next = resizeBudgetGrid(parsed, "flex");
    expect(next.sizingMode).toBe("flex");
    expect(next.autoSizedOnce).toBe(false);
    expect(next.columns).toEqual(
      fixed.columns.map(({ colId, hide }) => ({ colId, hide })),
    );
    expect(resizeBudgetGrid(next, "autoSize").sizingMode).toBe("autoSize");
    expect(parsed).toEqual(fixed);
  });
});

it("captures measured columns in order, drops control columns, bounds widths and rejects incomplete state", async () => {
  const { captureBudgetGridLayout } =
    await import("../src/grid-preferences.js");
  const columns = [
    { colId: "icon", width: 72 },
    { colId: "sharing", hide: true, width: 20 },
    { colId: "name", width: 10001 },
    { colId: "theme", hide: null, width: 140.4 },
    { colId: "iconSet", hide: false, width: null },
  ];
  expect(
    captureBudgetGridLayout(defaultBudgetGridLayout(true), columns).columns,
  ).toEqual([
    { colId: "sharing", hide: true, width: 60 },
    { colId: "name", hide: false, width: 10000 },
    { colId: "theme", hide: false, width: 140 },
    { colId: "iconSet", hide: false },
  ]);
  expect(
    captureBudgetGridLayout(
      defaultBudgetGridLayout(false),
      columns,
    ).columns.every((c) => c.width === undefined),
  ).toBe(true);
  expect(() =>
    captureBudgetGridLayout(defaultBudgetGridLayout(true), columns.slice(1, 3)),
  ).toThrow();
  expect(() =>
    captureBudgetGridLayout(defaultBudgetGridLayout(true), [
      { colId: "sharing", width: NaN },
      ...columns.slice(2),
    ]),
  ).toThrow();
});

it("keeps account columns independent while sharing exact layout operations and recovery shape", () => {
  const accounts = defaultAccountGridLayout(false);
  expect(accounts.columns.map((column) => column.colId)).toEqual([
    "name",
    "type",
    "description",
    "balance",
  ]);
  const moved = reorderAccountGridColumns(accounts, 3, 0);
  expect(moved.columns.map((column) => column.colId)).toEqual([
    "balance",
    "name",
    "type",
    "description",
  ]);
  expect(reorderAccountGridColumns(accounts, -1, 4)).toEqual(accounts);
  const fixed = captureAccountGridLayout(defaultAccountGridLayout(true), [
    { colId: "icon", width: 72 },
    { colId: "balance", width: 140.4, hide: true },
    { colId: "name", width: 50000 },
    { colId: "type", width: 1 },
    { colId: "description", width: null },
  ]);
  expect(fixed.columns).toEqual([
    { colId: "balance", width: 140, hide: true },
    { colId: "name", width: 10000, hide: false },
    { colId: "type", width: 60, hide: false },
    { colId: "description", hide: false },
  ]);
  expect(
    resizeAccountGrid(fixed, "flex").columns.every(
      (column) => column.width === undefined,
    ),
  ).toBe(true);
  expect(
    captureAccountGridLayout(
      accounts,
      fixed.columns.map((column) => ({
        colId: column.colId,
        hide: column.hide,
        width: column.width ?? null,
      })),
    ).columns.every((column) => column.width === undefined),
  ).toBe(true);
  expect(
    accountGridLayoutSchema.safeParse(defaultBudgetGridLayout(false)).success,
  ).toBe(false);
  expect(budgetGridLayoutSchema.safeParse(accounts).success).toBe(false);
  const grids = { budgets: defaultBudgetGridLayout(false), accounts: fixed };
  expect(
    requireSavedDisplayPreferences({ version: 1, gridLayouts: grids }),
  ).toEqual({ version: 1, gridLayouts: grids });
  expect(gridLayoutsSchema.parse(grids)).toEqual(grids);
  expect(accounts).toEqual(defaultAccountGridLayout(false));
  expect(() => captureAccountGridLayout(accounts, [])).toThrow();
});
