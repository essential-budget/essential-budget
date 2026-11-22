import { expect, it } from "vitest";
import {
  createDefaultCategoryColor,
  defaultCategoryColor,
  categoryTileTextColor,
} from "../src/category-color.js";
import type { CategoryViewRow } from "../src/category-state.js";
const base: CategoryViewRow = {
  id: "a",
  budgetId: "budget",
  name: "Home",
  description: null,
  iconName: null,
  parentId: null,
  type: "expense",
  sortOrder: "1",
  version: 1,
  pending: null,
};

it("chooses retained black or white tile text and refuses non-palette CSS", () => {
  expect(categoryTileTextColor("#000000")).toBe("#ffffff");
  expect(categoryTileTextColor("#FFFFFF")).toBe("#000000");
  expect(categoryTileTextColor("#0EA774")).toBe("#000000");
  expect(categoryTileTextColor("#000009")).toBe("#ffffff");
  for (const color of ["red", "#fff", "#aabbccff", "url(example)"])
    expect(() => categoryTileTextColor(color)).toThrow();
});

it("preserves default income and child contrast colors in both themes", () => {
  const income = { ...base, type: "income" as const };
  const child = { ...income, parentId: "parent" };
  expect(defaultCategoryColor(income, [], false)).toBe("#0EA774");
  expect(defaultCategoryColor(income, [], true)).toBe("#10B981");
  expect(defaultCategoryColor(child, [], false)).toBe("#34A17D");
  expect(defaultCategoryColor(child, [], true)).toBe("#40C79A");
});
it("shares expense/transfer palette positions by root identity and inherits their child colors", () => {
  const transfer = { ...base, id: "b", type: "transfer" as const };
  const rows = [
    transfer,
    { ...base, id: "foreign", budgetId: "elsewhere", sortOrder: "0" },
    { ...base, id: "income", type: "income" as const, sortOrder: "0" },
    base,
  ];
  expect(defaultCategoryColor(base, rows, false)).toBe("#3880FF");
  expect(defaultCategoryColor(transfer, rows, true)).toBe("#5260FF");
  const child = { ...base, id: "child", parentId: base.id };
  expect(defaultCategoryColor(child, rows, false)).toBe("#568AE6");
  expect(defaultCategoryColor(child, rows, true)).toBe("#6099FF");
  expect(
    defaultCategoryColor({ ...child, parentId: transfer.id }, rows, false),
  ).toBe("#7580FF");
  expect(defaultCategoryColor(base, [], false)).toBe("#3880FF");
  expect(defaultCategoryColor(child, [], true)).toBe("#6099FF");
});
it("cycles the complete measured child palette without depending on a filtered display", () => {
  const rows = Array.from({ length: 9 }, (_, index) => ({
    ...base,
    id: String(index),
    sortOrder: String(index + 1),
  }));
  expect(
    rows.map((parent) =>
      defaultCategoryColor({ ...base, parentId: parent.id }, rows, false),
    ),
  ).toEqual([
    "#568AE6",
    "#7580FF",
    "#EF697B",
    "#A78826",
    "#4996BA",
    "#88898E",
    "#B3845E",
    "#A27DF8",
    "#568AE6",
  ]);
  expect(
    rows.map((parent) =>
      defaultCategoryColor({ ...base, parentId: parent.id }, rows, true),
    ),
  ).toEqual([
    "#6099FF",
    "#7580FF",
    "#EF697B",
    "#FFD03A",
    "#64CEFF",
    "#A8A9B0",
    "#F6B581",
    "#A27DF8",
    "#6099FF",
  ]);
});

it("prepares independent budget palettes once and keeps draft fallback stable", () => {
  const foreign = {
    ...base,
    id: "foreign",
    budgetId: "elsewhere",
    sortOrder: "0",
  };
  const second = { ...base, id: "second", sortOrder: "2" };
  const colors = createDefaultCategoryColor([foreign, base, second], false);
  expect(colors(base)).toBe("#3880FF");
  expect(colors(second)).toBe("#5260FF");
  expect(colors(foreign)).toBe("#3880FF");
  expect(colors({ ...base, id: "draft" })).toBe("#3880FF");
  expect(colors({ ...base, budgetId: "missing" })).toBe("#3880FF");
});
