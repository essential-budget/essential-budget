import { expect, it } from "vitest";
import type { CategoryEntity } from "../src/categories.js";
import { projectCategoryOrder } from "../src/category-projection.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (
  n: number,
  parent: number | null,
  rank: number,
): CategoryEntity => ({
  id: id(n),
  budgetId: id(20),
  name: `Category ${n}`,
  type: "expense",
  description: null,
  iconName: null,
  parentId: parent === null ? null : id(parent),
  sortOrder: String(rank),
  version: 1,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
});
const rows = [
  row(1, null, 1),
  row(2, 1, 1),
  row(3, 1, 2),
  row(4, null, 2),
  row(5, 4, 1),
  row(6, null, 3),
  { ...row(7, null, 4), type: "income" as const },
];
const visible = rows.map((row) => row.id);
const project = (source: number, over: number, offset: number, ids = visible) =>
  projectCategoryOrder(rows, ids, id(source), id(over), offset);
it("moves complete roots and preserves hidden child subtrees", () => {
  const before = structuredClone(rows);
  const result = project(1, 6, 0)!;
  expect(result).toMatchObject({ depth: 0, parentId: null });
  expect(result.order.map((row) => row.categoryId)).toEqual([
    id(4),
    id(5),
    id(6),
    id(1),
    id(2),
    id(3),
  ]);
  expect(project(6, 1, 0)!.order.map((row) => row.categoryId)).toEqual([
    id(6),
    id(1),
    id(2),
    id(3),
    id(4),
    id(5),
  ]);
  expect(rows).toEqual(before);
});
it("projects a leaf under a same-type root and detaches a child using horizontal movement", () => {
  expect(
    project(6, 4, 50)!.order.find((row) => row.categoryId === id(6))?.parentId,
  ).toBe(id(1));
  expect(
    project(2, 6, -50)!.order.find((row) => row.categoryId === id(2))?.parentId,
  ).toBeNull();
  expect(
    project(6, 6, 50)!.order.find((row) => row.categoryId === id(6))?.parentId,
  ).toBe(id(4));
  expect(
    project(5, 3, 0)!.order.find((row) => row.categoryId === id(5))?.parentId,
  ).toBe(id(1));
  expect(project(3, 2, 0)!.order.map((row) => row.categoryId)).toEqual([
    id(1),
    id(3),
    id(2),
    id(4),
    id(5),
    id(6),
  ]);
});
it("uses visible neighbors without losing filtered siblings or permitting hidden child nesting", () => {
  const filtered = [id(1), id(2), id(4), id(6)];
  expect(
    project(2, 6, 50, filtered)!.order.find((row) => row.categoryId === id(2))
      ?.parentId,
  ).toBe(id(6));
  expect(
    project(6, 4, 0, filtered)!.order.map((row) => row.categoryId),
  ).toEqual([id(1), id(2), id(3), id(6), id(4), id(5)]);
  expect(project(1, 6, 50, filtered)).toBeNull();
  expect(
    project(2, 2, -50, [id(1), id(2), id(4), id(5), id(6)])!.parentId,
  ).toBeNull();
});
it("rejects invalid boundaries, cross-type targets, descendant targets and no-op moves", () => {
  for (const [source, over, offset] of [
    [99, 1, 0],
    [1, 99, 0],
    [1, 7, 0],
    [1, 2, 0],
    [1, 6, 50],
    [2, 2, 0],
    [1, 1, 0],
    [6, 6, Infinity],
    [6, 6, NaN],
  ] as const)
    expect(project(source, over, offset)).toBeNull();
  expect(project(2, 1, 0, [id(1), id(1), id(2)])).toBeNull();
  expect(project(2, 1, 0, [id(1), id(2), id(99)])).toBeNull();
  expect(project(2, 1, 0, [id(1)])).toBeNull();
  expect(project(2, 1, 0, [id(2)])).toBeNull();
  expect(
    projectCategoryOrder(
      rows.map((row) =>
        row.id === id(4) ? { ...row, budgetId: id(21) } : row,
      ),
      visible,
      id(2),
      id(4),
      0,
    ),
  ).toBeNull();
  for (const indentation of [0, -1, Infinity])
    expect(
      projectCategoryOrder(rows, visible, id(2), id(4), 0, indentation),
    ).toBeNull();
  expect(project(2, 3, 0, [id(3), id(2)])).toBeNull();
});
