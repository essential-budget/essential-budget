import { describe, expect, it } from "vitest";
import type { MeasuredGridColumn } from "../src/grid-preferences.js";
import {
  capturePlannerGridPreferences,
  capturePlannerGridMeasurements,
  plannerGridColumnKey,
  plannerGridColumns,
  plannerHeaderGroups,
  reorderPlannerGridColumns,
  resetPlannerGridLayout,
  resolvePlannerGridPreferences,
  type SavedPlannerColumn,
  type SavedPlannerGrid,
} from "../src/planner-preferences.js";

const budgetId = "00000000-0000-4000-8000-000000000020";
const otherBudget = "00000000-0000-4000-8000-000000000030";
const accountId = "00000000-0000-4000-8000-000000000021";
const secondAccount = "00000000-0000-4000-8000-000000000022";
const missingAccount = "00000000-0000-4000-8000-000000000023";
const scope = { budgetId, accountIds: [accountId, secondAccount] };
const fields = [
  "type",
  "category",
  "name",
  "account",
  "amount",
  "due",
  "status",
  "automatic",
] as const;
const field = (name: (typeof fields)[number]): SavedPlannerColumn => ({
  kind: "field",
  field: name,
});
const account: SavedPlannerColumn = { kind: "account", budgetId, accountId };
const foreign: SavedPlannerColumn = {
  ...account,
  budgetId: otherBudget,
  hidden: false,
  width: 181.25,
  flex: null,
  pinned: "right",
  sort: "asc",
  sortIndex: 7,
};
const historical: SavedPlannerColumn = {
  ...account,
  kind: "historical-account",
  hidden: null,
  width: 144.5,
  flex: 2.25,
  pinned: null,
  sort: null,
  sortIndex: null,
};
const deleted: SavedPlannerColumn = {
  ...account,
  accountId: missingAccount,
  hidden: true,
};
const keys = (grid: SavedPlannerGrid) => grid.columns.map(plannerGridColumnKey);
const activeKeys = [
  ...fields,
  `account:${budgetId}:${accountId}`,
  `account:${budgetId}:${secondAccount}`,
];

describe("scoped Planner column resolution and capture", () => {
  it("maps stored header numbers in retained order", () => {
    expect(plannerHeaderGroups).toEqual([
      "none",
      "month",
      "week",
      "pay-period",
      "quarter",
      "year",
    ]);
  });
  it("derives library state without changing raw optional, null or fractional layout facts", () => {
    const input = {
      version: 1,
      grid: {
        sizingMode: "autoSize",
        autoSizedOnce: true,
        columns: [
          {
            ...field("name"),
            hidden: null,
            width: 127.25,
            flex: null,
            pinned: "right",
            sort: "desc",
            sortIndex: 0,
          },
          { ...field("type"), hidden: true },
        ],
      },
    };
    const fixed = resolvePlannerGridPreferences(
      input,
      { budgetId, accountIds: [] },
      false,
    );
    const before = structuredClone(fixed);
    const columns = plannerGridColumns(fixed);
    expect(columns[0]).toEqual({
      colId: "name",
      hide: false,
      width: 127.25,
      pinned: "right",
      sort: "desc",
      sortIndex: 0,
    });
    expect(columns.find((column) => column.colId === "type")).toEqual({
      colId: "type",
      hide: true,
      pinned: null,
      sort: null,
      sortIndex: null,
    });
    const flex = plannerGridColumns({ ...fixed, sizingMode: "flex" });
    expect(flex[0]).toEqual({
      colId: "name",
      hide: false,
      pinned: "right",
      sort: "desc",
      sortIndex: 0,
    });
    expect(fixed).toEqual(before);
  });
  it("captures complete library order and fixed sizes while preserving unrelated portable facts", () => {
    const input = {
      version: 1,
      grid: {
        sizingMode: "autoSize",
        autoSizedOnce: true,
        columns: [
          {
            ...field("name"),
            hidden: null,
            width: 123.25,
            flex: 1.5,
            pinned: "left",
            sort: "asc",
            sortIndex: 0,
          },
        ],
      },
    };
    const layout = resolvePlannerGridPreferences(
      input,
      { budgetId, accountIds: [] },
      false,
    );
    const measured: MeasuredGridColumn[] = plannerGridColumns(layout).reverse();
    const name = measured.find((column) => column.colId === "name")!;
    name.width = 181.75;
    const order = capturePlannerGridMeasurements(layout, measured, "order");
    expect(keys(order)).toEqual([...keys(layout)].reverse());
    expect(
      order.columns.find((column) => plannerGridColumnKey(column) === "name"),
    ).toEqual(input.grid.columns[0]);
    const next = capturePlannerGridMeasurements(layout, [
      { colId: "icon", width: 72 },
      ...measured,
    ]);
    expect(
      next.columns.find((column) => plannerGridColumnKey(column) === "name"),
    ).toEqual({
      ...input.grid.columns[0],
      width: 181.75,
    });
    name.hide = true;
    expect(
      capturePlannerGridMeasurements(layout, measured).columns.find(
        (column) => plannerGridColumnKey(column) === "name",
      )?.hidden,
    ).toBe(true);
    name.hide = null;
    name.width = null;
    expect(
      capturePlannerGridMeasurements(layout, measured).columns.find(
        (column) => plannerGridColumnKey(column) === "name",
      ),
    ).toEqual(input.grid.columns[0]);
    delete name.hide;
    delete name.width;
    expect(
      capturePlannerGridMeasurements(layout, measured).columns.find(
        (column) => plannerGridColumnKey(column) === "name",
      ),
    ).toEqual(input.grid.columns[0]);
    name.width = 999;
    expect(
      capturePlannerGridMeasurements(
        { ...layout, sizingMode: "flex" },
        measured,
      ).columns.find((column) => plannerGridColumnKey(column) === "name"),
    ).toEqual(input.grid.columns[0]);
    expect(
      layout.columns.find((column) => plannerGridColumnKey(column) === "name"),
    ).toEqual(input.grid.columns[0]);
  });
  it("refuses partial, duplicate and foreign library measurements or invalid fixed widths", () => {
    const layout = resolvePlannerGridPreferences({}, scope, true);
    const measured = plannerGridColumns(layout);
    for (const invalid of [
      measured.slice(1),
      [...measured, measured[0]!],
      [measured[1]!, ...measured.slice(1)],
      [{ colId: "unknown" }, ...measured.slice(1)],
      ...[0, -1, Infinity, Number.NaN, Number.MAX_SAFE_INTEGER + 1].map(
        (width) => [{ ...measured[0]!, width }, ...measured.slice(1)],
      ),
    ])
      expect(() => capturePlannerGridMeasurements(layout, invalid)).toThrow(
        "invalid_input",
      );
  });
  it("reorders exact identities and resets only active columns without reviving historical references", () => {
    const input = {
      version: 1,
      grid: {
        columns: [
          historical,
          foreign,
          deleted,
          { ...field("name"), hidden: true, width: 120 },
        ],
      },
    };
    const layout = resolvePlannerGridPreferences(input, scope, false);
    const before = structuredClone(layout);
    const reordered = reorderPlannerGridColumns(
      layout,
      0,
      layout.columns.length - 1,
    );
    expect(keys(reordered)).toEqual([
      ...keys(layout).slice(1),
      keys(layout)[0],
    ]);
    expect(layout).toEqual(before);
    for (const [from, to] of [
      [-1, 0],
      [0, -1],
      [0.5, 1],
      [0, 1.5],
      [layout.columns.length, 0],
      [0, layout.columns.length],
    ]) {
      expect(reorderPlannerGridColumns(layout, from!, to!)).toBe(layout);
    }
    const reset = resetPlannerGridLayout(input, scope, true);
    expect(reset.sizingMode).toBe("autoSize");
    expect(reset.autoSizedOnce).toBe(false);
    expect(keys(reset)).toEqual([
      ...fields,
      `account:${budgetId}:${secondAccount}`,
    ]);
    expect(
      reset.columns.every(
        (column) => column.hidden === false && column.width === undefined,
      ),
    ).toBe(true);
    const saved = capturePlannerGridPreferences(input, scope, reset);
    if (!("grid" in saved) || !saved.grid)
      throw new Error("Expected saved grid");
    expect(saved.grid.columns).toEqual(
      expect.arrayContaining([historical, foreign, deleted]),
    );
  });
  it("starts with visible fields and accounts, choosing mobile sizing only when unspecified", () => {
    for (const mobile of [false, true]) {
      for (const input of [
        {},
        { version: 1, viewMode: "calendar", forecastYears: 5 },
      ]) {
        const result = resolvePlannerGridPreferences(input, scope, mobile);
        expect(result.sizingMode).toBe(mobile ? "autoSize" : "flex");
        expect(result.autoSizedOnce).toBe(false);
        expect(keys(result)).toEqual(activeKeys);
        expect(result.columns.every((column) => column.hidden === false)).toBe(
          true,
        );
      }
    }
    expect(
      keys(
        resolvePlannerGridPreferences({}, { budgetId, accountIds: [] }, false),
      ),
    ).toEqual(fields);
  });

  it("inserts missing static columns hidden in definition order while keeping new accounts visible", () => {
    const input = {
      version: 1,
      grid: { columns: [field("name"), field("type"), account] },
    };
    const result = resolvePlannerGridPreferences(input, scope, false);
    expect(keys(result)).toEqual([
      "name",
      "account",
      "amount",
      "due",
      "status",
      "automatic",
      "type",
      "category",
      `account:${budgetId}:${accountId}`,
      `account:${budgetId}:${secondAccount}`,
    ]);
    expect(
      result.columns
        .filter((column) => column.hidden === true)
        .map(plannerGridColumnKey),
    ).toEqual(["account", "amount", "due", "status", "automatic", "category"]);
    expect(result.columns.at(-1)?.hidden).toBe(false);
    const empty = resolvePlannerGridPreferences(
      { version: 1, grid: { columns: [] } },
      scope,
      true,
    );
    expect(
      empty.columns.slice(0, 8).every((column) => column.hidden === true),
    ).toBe(true);
    expect(
      empty.columns.slice(8).every((column) => column.hidden === false),
    ).toBe(true);
  });

  it("preserves exact saved facts and order independently of current account order", () => {
    const current = {
      ...account,
      hidden: null,
      width: 127.5,
      flex: 1.25,
      pinned: "left" as const,
      sort: "desc" as const,
      sortIndex: 0,
    };
    const columns = [
      current,
      ...fields.map(field),
      { ...account, accountId: secondAccount },
    ];
    const input = {
      version: 1,
      grid: { sizingMode: "flex", autoSizedOnce: true, columns },
    };
    const before = structuredClone(input);
    const result = resolvePlannerGridPreferences(
      input,
      { budgetId, accountIds: [secondAccount, accountId] },
      true,
    );
    expect(result).toEqual(input.grid);
    result.columns[0]!.hidden = true;
    expect(input).toEqual(before);
    expect(
      resolvePlannerGridPreferences(
        {
          version: 1,
          grid: { ...input.grid, sizingMode: "autoSize", autoSizedOnce: false },
        },
        scope,
        false,
      ).sizingMode,
    ).toBe("autoSize");
  });

  it("does not reactivate historical accounts, including a matching live account identity", () => {
    const input = {
      version: 1,
      grid: { columns: [historical, foreign, deleted, ...fields.map(field)] },
    };
    const result = resolvePlannerGridPreferences(input, scope, false);
    expect(keys(result)).toEqual([
      `account:${budgetId}:${secondAccount}`,
      ...fields,
    ]);
    expect(
      result.columns.some((column) => column.kind === "historical-account"),
    ).toBe(false);
    const other = resolvePlannerGridPreferences(
      input,
      { budgetId: otherBudget, accountIds: [accountId] },
      false,
    );
    expect(other.columns[0]).toEqual(foreign);
    expect(other.columns.filter((column) => column.kind !== "field")).toEqual([
      foreign,
    ]);
    const restored = resolvePlannerGridPreferences(
      input,
      { budgetId, accountIds: [missingAccount] },
      false,
    );
    expect(restored.columns[0]).toEqual(deleted);
  });

  it("captures new complete layouts without retaining caller-owned objects", () => {
    const layout = resolvePlannerGridPreferences({}, scope, true);
    const before = structuredClone(layout);
    const result = capturePlannerGridPreferences({}, scope, layout);
    expect(result).toEqual({ version: 1, grid: layout });
    if (!("grid" in result) || !result.grid)
      throw new Error("Expected captured grid");
    result.grid.columns[0]!.hidden = true;
    expect(layout).toEqual(before);
    expect(
      capturePlannerGridPreferences(
        { version: 1, viewMode: "calendar", forecastYears: 3 },
        scope,
        layout,
      ),
    ).toEqual({
      version: 1,
      viewMode: "calendar",
      forecastYears: 3,
      grid: layout,
    });
  });

  it("keeps inactive columns near old neighbors without losing any saved metadata", () => {
    const input = {
      version: 1,
      viewMode: "calendar",
      forecastYears: 5,
      grid: {
        columns: [field("type"), historical, foreign, field("name"), deleted],
      },
    };
    const before = structuredClone(input);
    const layout = resolvePlannerGridPreferences(input, scope, false);
    const names = [
      "name",
      "automatic",
      "status",
      "due",
      "amount",
      "account",
      "category",
      "type",
    ];
    const columns = names.map((name) =>
      layout.columns.find((column) => plannerGridColumnKey(column) === name)!,
    );
    columns.push(
      layout.columns.find(
        (column) =>
          plannerGridColumnKey(column) ===
          `account:${budgetId}:${secondAccount}`,
      )!,
    );
    const result = capturePlannerGridPreferences(input, scope, {
      ...layout,
      columns,
    });
    expect(result).toMatchObject({ viewMode: "calendar", forecastYears: 5 });
    if (!("grid" in result) || !result.grid)
      throw new Error("Expected captured grid");
    expect(keys(result.grid)).toEqual([
      plannerGridColumnKey(historical),
      plannerGridColumnKey(foreign),
      "name",
      plannerGridColumnKey(deleted),
      "automatic",
      "status",
      "due",
      "amount",
      "account",
      "category",
      "type",
      `account:${budgetId}:${secondAccount}`,
    ]);
    expect(result.grid.columns[0]).toEqual(historical);
    expect(result.grid.columns[1]).toEqual(foreign);
    expect(result.grid.columns[3]).toEqual(deleted);
    expect(input).toEqual(before);
  });

  it("appends inactive columns with no saved active neighbor in their original order", () => {
    const input = { version: 1, grid: { columns: [foreign, deleted] } };
    const layout = resolvePlannerGridPreferences(input, scope, false);
    const result = capturePlannerGridPreferences(input, scope, layout);
    expect(result).toEqual({
      version: 1,
      grid: { ...layout, columns: [...layout.columns, foreign, deleted] },
    });
  });

  it("rejects missing, duplicate, foreign, historical and stale captured columns", () => {
    const layout = resolvePlannerGridPreferences({}, scope, false);
    for (const columns of [
      layout.columns.slice(1),
      [...layout.columns, account],
      [layout.columns[1], ...layout.columns.slice(1)],
      [...layout.columns.slice(0, -1), foreign],
      [...layout.columns.slice(0, -1), historical],
    ])
      expect(() =>
        capturePlannerGridPreferences({}, scope, { ...layout, columns }),
      ).toThrow("invalid_input");
    expect(() => capturePlannerGridPreferences({}, scope, undefined)).toThrow(
      "invalid_input",
    );
    expect(() => capturePlannerGridPreferences({}, scope, null)).toThrow(
      "invalid_input",
    );
    expect(() =>
      capturePlannerGridPreferences(
        {},
        { budgetId, accountIds: [accountId] },
        layout,
      ),
    ).toThrow("invalid_input");
    const historyInput = { version: 1, grid: { columns: [historical] } };
    expect(() =>
      capturePlannerGridPreferences(historyInput, scope, layout),
    ).toThrow("invalid_input");
  });

  it("refuses conflicting sort priorities instead of silently rewriting inactive facts", () => {
    const input = { version: 1, grid: { columns: [foreign] } };
    const layout = resolvePlannerGridPreferences(input, scope, false);
    layout.columns[0] = { ...layout.columns[0]!, sort: "asc", sortIndex: 7 };
    expect(() => capturePlannerGridPreferences(input, scope, layout)).toThrow(
      "invalid_input",
    );
  });

  it("validates the saved contract and exact current scope at resolution and capture boundaries", () => {
    for (const current of [
      null,
      {},
      { ...scope, accountIds: [accountId, accountId] },
      { ...scope, budgetId: "bad" },
      { ...scope, accountIds: ["bad"] },
      { ...scope, name: "Untrusted" },
    ]) {
      expect(() => resolvePlannerGridPreferences({}, current, false)).toThrow();
      expect(() => capturePlannerGridPreferences({}, current, {})).toThrow();
    }
    for (const input of [
      null,
      { version: 2 },
      { version: 1, grid: { columns: [account, account] } },
    ]) {
      expect(() => resolvePlannerGridPreferences(input, scope, false)).toThrow(
        "invalid_input",
      );
      expect(() => capturePlannerGridPreferences(input, scope, {})).toThrow(
        "invalid_input",
      );
    }
  });
});
