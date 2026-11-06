import { expect, it } from "vitest";
import { categoryTree, filterCategoryNames } from "../src/category-tree.js";
import type { CategoryViewRow } from "../src/category-state.js";

const row = (
  id: string,
  name: string,
  parentId: string | null = null,
  sortOrder: string | null = "1",
): CategoryViewRow => ({
  id,
  name,
  parentId,
  sortOrder,
  budgetId: "budget",
  type: "expense",
  description: null,
  iconName: null,
  version: 1,
  pending: null,
});

it("orders roots and children by exact rank then identity and puts pending unranked rows last", () => {
  const rows = [
    row("z", "Pending Z", null, null),
    row("b", "Later", null, "1.00000000000000000002"),
    row("a", "Earlier", null, "1.00000000000000000001"),
    row("y", "Pending Y", null, null),
    row("d", "Child D", "a"),
    row("c", "Child C", "a"),
    row("e", "Unranked child", "a", null),
  ];
  const snapshot = structuredClone(rows);
  const tree = categoryTree(rows, "");
  expect(tree.matched).toBe(0);
  expect(tree.items.map((item) => item.row.id)).toEqual(["a", "b", "y", "z"]);
  expect(tree.items[0]?.children.map((child) => child.id)).toEqual([
    "c",
    "d",
    "e",
  ]);
  expect(categoryTree(rows, "   ")).toEqual(tree);
  expect(rows).toEqual(snapshot);
  expect(categoryTree([], "")).toEqual({ items: [], matched: 0 });
});

it("keeps only matching names and their ancestors without including unrelated siblings or foreign children", () => {
  const parent = row("a", "Housing"),
    child = row("b", "Rent", "a"),
    sibling = row("c", "Electricity", "a");
  const rows = [
    parent,
    child,
    sibling,
    row("d", "Renters insurance"),
    { ...row("e", "Foreign", "a"), budgetId: "elsewhere" },
  ];
  expect(categoryTree(rows, "RENT")).toEqual({
    matched: 2,
    items: [
      { row: parent, children: [child] },
      { row: rows[3], children: [] },
    ],
  });
  expect(categoryTree(rows, "Housing")).toEqual({
    matched: 1,
    items: [{ row: parent, children: [] }],
  });
  expect(categoryTree(rows, "no match")).toEqual({ matched: 0, items: [] });
  expect(categoryTree(rows, "").items[0]?.children).toEqual([child, sibling]);
});

it("filters parent names with the same case-insensitive search and preserves empty searches", () => {
  const rows = [{ name: "Housing" }, { name: "Income" }];
  expect(filterCategoryNames(rows, "  ")).toBe(rows);
  expect(filterCategoryNames(rows, "HOUS")).toEqual([rows[0]]);
  expect(filterCategoryNames(rows, "absent")).toEqual([]);
});
