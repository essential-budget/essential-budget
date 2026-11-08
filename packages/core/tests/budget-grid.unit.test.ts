import { expect, it } from "vitest";
import {
  groupBudgetGridRows,
  reorderBudgetGridRows,
} from "../src/budget-grid.js";
import type { BudgetEntity } from "../src/budgets.js";
const budget = (
  id: string,
  sharingMode: "personal" | "shared",
): BudgetEntity & { pending: null } => ({
  pending: null,
  id,
  name: id,
  currency: "USD",
  permission: "owner",
  version: 1,
  sharingMode,
  receiptsFirst: false,
  shareDetailsVisibleToAll: false,
  isAiGenerated: false,
  themeId: null,
  iconSetId: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});
const a = budget("a", "personal"),
  b = budget("b", "personal"),
  c = budget("c", "shared"),
  d = budget("d", "shared");
const details = { a, b, c, d };
it("uses saved grouping for sole owners, orders each group, and marks missing details without inferring access", () => {
  expect(groupBudgetGridRows([], {}, [])).toEqual([]);
  const rows = groupBudgetGridRows(
    [a, b, c, d, { ...a, id: "waiting" }, { ...b, id: "later" }],
    details,
    ["d", "b", "a", "c"],
  );
  expect(rows.map((row) => row.id)).toEqual([
    "header-personal",
    "b",
    "a",
    "header-shared",
    "d",
    "c",
    "header-unconfirmed",
    "waiting",
    "later",
  ]);
  expect(rows.filter((row) => row.header).map((row) => row.count)).toEqual([
    2, 2, 2,
  ]);
  expect(rows.at(-1)).toMatchObject({
    header: false,
    group: "unconfirmed",
    detail: undefined,
  });
  expect(groupBudgetGridRows([c], { c }, [])[0]).toEqual({
    id: "header-shared",
    header: true,
    group: "shared",
    count: 1,
  });
  expect(Object.keys(details)).toEqual(["a", "b", "c", "d"]);
});
it("reorders within a group, including its header/end, while preserving other global slots", () => {
  const order = ["a", "c", "b", "d"];
  const rows = groupBudgetGridRows([a, b, c, d], details, order);
  expect(reorderBudgetGridRows(rows, order, "a", 2)).toEqual([
    "b",
    "c",
    "a",
    "d",
  ]);
  expect(reorderBudgetGridRows(rows, order, "b", 0)).toEqual([
    "b",
    "c",
    "a",
    "d",
  ]);
  expect(reorderBudgetGridRows(rows, order, "d", 4)).toEqual([
    "a",
    "d",
    "b",
    "c",
  ]);
  expect(reorderBudgetGridRows(rows, order, "a", 1)).toBeNull();
  expect(order).toEqual(["a", "c", "b", "d"]);
});
it("refuses cross-group, header, pending, missing, fractional/out-of-range and stale-source drags", () => {
  const rows = groupBudgetGridRows(
    [a, b, c, d, { ...a, id: "waiting" }],
    { ...details, b: { ...b } },
    ["a", "b", "c", "d", "waiting"],
  );
  const order = ["a", "b", "c", "d", "waiting"];
  for (const [id, index] of [
    ["a", 3],
    ["header-personal", 1],
    ["waiting", 7],
    ["unknown", 1],
    ["a", -1],
    ["a", 1.5],
    ["a", 99],
  ] as const)
    expect(reorderBudgetGridRows(rows, order, id, index)).toBeNull();
  const pending = groupBudgetGridRows(
    [{ ...a, pending: "saving" }, b],
    { a, b },
    ["a", "b"],
  );
  expect(reorderBudgetGridRows(pending, ["a", "b"], "a", 2)).toBeNull();
  for (const stale of [
    ["a", "b"],
    ["a", "b", "c", "d", "d"],
    ["a", "b", "c", "d", "revoked"],
  ])
    expect(reorderBudgetGridRows(rows, stale, "a", 2)).toBeNull();
});
