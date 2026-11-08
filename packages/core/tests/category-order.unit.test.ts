import { expect, it } from "vitest";
import {
  categoryCommandSchema,
  categoryOrderSchema,
  type CategoryEntity,
} from "../src/categories.js";
import { moveCategoryOrder } from "../src/category-order.js";
import { matchesCategoryReceipt } from "../src/category-receipt.js";
import {
  initialCategoryRecords,
  optimisticCategoryRows,
  categoryMutationResource,
  categoryMutationsOverlap,
  applyCategoryReceipt,
} from "../src/category-state.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const budget = id(20);
const row = (
  n: number,
  parent: number | null,
  rank: string,
): CategoryEntity => ({
  id: id(n),
  budgetId: budget,
  name: `Category ${n}`,
  description: `Detail ${n}`,
  iconName: "House",
  type: "expense",
  parentId: parent === null ? null : id(parent),
  sortOrder: rank,
  version: 1,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
});
const rows = [
  row(1, null, "10"),
  row(2, 1, "1"),
  row(3, 1, "2"),
  row(4, null, "20"),
  row(5, 4, "1"),
  row(6, null, "30"),
  { ...row(7, null, "1"), type: "income" as const },
];
const moved = moveCategoryOrder(rows, id(2), id(4), id(5), true)!;
const command = categoryCommandSchema.parse({
  command: "category.reorder",
  requestId: id(30),
  budgetId: budget,
  categoryId: id(2),
  type: "expense",
  order: moved,
});
const receipt = {
  requestId: id(30),
  scopeRevision: 2,
  deleted: [],
  entities: moved.map((entry, index) => ({
    kind: "category",
    entity: {
      ...rows.find((r) => r.id === entry.categoryId)!,
      version: 2,
      parentId: entry.parentId,
      sortOrder: String(index + 1),
    },
  })),
};
const initial = () =>
  initialCategoryRecords({
    budgetId: budget,
    permission: "owner",
    scopeRevision: 1,
    items: rows,
  });

it("moves leaves across parents while preserving hidden siblings, other types and immutable input", () => {
  const before = structuredClone(rows);
  expect(moved.map((entry) => entry.categoryId)).toEqual([
    id(1),
    id(3),
    id(4),
    id(5),
    id(2),
    id(6),
  ]);
  expect(moved.find((entry) => entry.categoryId === id(2))).toEqual({
    categoryId: id(2),
    expectedVersion: 1,
    parentId: id(4),
  });
  expect(
    moveCategoryOrder(rows, id(2), id(1), id(3), true)?.map(
      (entry) => entry.categoryId,
    ),
  ).toEqual([id(1), id(3), id(2), id(4), id(5), id(6)]);
  expect(rows).toEqual(before);
});
it("moves complete root subtrees, detaches a child and appends a root leaf to a parent", () => {
  expect(
    moveCategoryOrder(rows, id(1), null, id(6), true)?.map(
      (entry) => entry.categoryId,
    ),
  ).toEqual([id(4), id(5), id(6), id(1), id(2), id(3)]);
  expect(
    moveCategoryOrder(rows, id(6), null, id(1), false)?.map(
      (entry) => entry.categoryId,
    ),
  ).toEqual([id(6), id(1), id(2), id(3), id(4), id(5)]);
  expect(
    moveCategoryOrder(rows, id(3), null, id(4), false)?.find(
      (entry) => entry.categoryId === id(3),
    )?.parentId,
  ).toBeNull();
  expect(
    moveCategoryOrder(rows, id(6), id(4), null, true)?.find(
      (entry) => entry.categoryId === id(6),
    )?.parentId,
  ).toBe(id(4));
  expect(
    moveCategoryOrder(rows, id(1), null, null, true)?.map(
      (entry) => entry.categoryId,
    ),
  ).toEqual([id(4), id(5), id(6), id(1), id(2), id(3)]);
});
it("refuses invalid scopes, missing peers, a third level and no-op movements without inventing a command", () => {
  for (const [source, parent, target] of [
    [9, null, 1],
    [2, 2, 3],
    [2, 1, 2],
    [1, 4, 5],
    [2, 7, null],
    [2, 9, null],
    [2, 1, 9],
    [2, 1, 5],
  ] as const)
    expect(
      moveCategoryOrder(
        rows,
        id(source),
        parent === null ? null : id(parent),
        target === null ? null : id(target),
        false,
      ),
    ).toBeNull();
  expect(moveCategoryOrder(rows, id(2), id(1), id(3), false)).toBeNull();
  expect(
    moveCategoryOrder([...rows, row(8, 9, "1")], id(8), null, id(1), false),
  ).toBeNull();
  expect(
    moveCategoryOrder([...rows, row(8, 9, "1")], id(6), null, id(1), false),
  ).toBeNull();
  expect(
    moveCategoryOrder(
      rows.map((r) => ({ ...r, version: 0 })),
      id(6),
      null,
      id(1),
      false,
    ),
  ).toBeNull();
});
it("requires a strict complete two-level identity list with the dragged category present", () => {
  for (const order of [
    [],
    [moved[0], moved[0]],
    [{ categoryId: id(1), expectedVersion: 1, parentId: id(1) }],
    [{ categoryId: id(1), expectedVersion: 1, parentId: id(9) }],
    [{ categoryId: id(1), expectedVersion: 0, parentId: null }],
    [{ ...moved[0], sortOrder: "1" }],
    [
      { categoryId: id(1), expectedVersion: 1, parentId: null },
      { categoryId: id(2), expectedVersion: 1, parentId: id(1) },
      { categoryId: id(3), expectedVersion: 1, parentId: id(2) },
    ],
  ])
    expect(categoryOrderSchema.safeParse(order).success).toBe(false);
  expect(
    categoryCommandSchema.safeParse({ ...command, categoryId: id(9) }).success,
  ).toBe(false);
  expect(
    categoryCommandSchema.safeParse({ ...command, actor: id(1) }).success,
  ).toBe(false);
});
it("correlates every identity, next version, type, parent and exact server rank independently of receipt order", () => {
  expect(matchesCategoryReceipt(command, receipt)).toBe(true);
  expect(
    matchesCategoryReceipt(command, {
      ...receipt,
      entities: [...receipt.entities].reverse(),
    }),
  ).toBe(true);
  expect(
    matchesCategoryReceipt(command, {
      ...receipt,
      entities: receipt.entities.slice(1),
    }),
  ).toBe(false);
  for (const patch of [
    { id: id(9) },
    { version: 3 },
    { type: "income" },
    { parentId: id(6) },
    { sortOrder: "1.5" },
  ])
    expect(
      matchesCategoryReceipt(command, {
        ...receipt,
        entities: [
          {
            ...receipt.entities[0],
            entity: { ...receipt.entities[0]!.entity, ...patch },
          },
          ...receipt.entities.slice(1),
        ],
      }),
    ).toBe(false);
  expect(
    matchesCategoryReceipt(
      {
        ...command,
        order: moved.map((entry) => ({
          ...entry,
          expectedVersion: Number.MAX_SAFE_INTEGER,
        })),
      },
      receipt,
    ),
  ).toBe(false);
});
it("keeps optimistic parents and ranks separate from committed versions and metadata", () => {
  const state = initial();
  const optimistic = optimisticCategoryRows(state, [
    { command, status: "uncertain" },
  ]);
  expect(optimistic.find((r) => r.id === id(2))).toMatchObject({
    parentId: id(4),
    sortOrder: "5",
    version: 1,
    description: "Detail 2",
    pending: "uncertain",
  });
  expect(optimistic.find((r) => r.id === id(7))).toMatchObject({
    sortOrder: "1",
    version: 1,
    pending: null,
  });
  expect(state.rows.find((r) => r.id === id(2))?.parentId).toBe(id(1));
  const empty = initialCategoryRecords({
    budgetId: budget,
    permission: "owner",
    scopeRevision: 1,
    items: [],
  });
  expect(
    optimisticCategoryRows(empty, [{ command, status: "saving" }]),
  ).toEqual([]);
  const committed = applyCategoryReceipt(state, receipt);
  expect(committed.rows.find((r) => r.id === id(2))).toMatchObject({
    parentId: id(4),
    version: 2,
    sortOrder: "5",
  });
  expect(categoryMutationResource(command)).toBe(`order:${budget}:expense`);
});
it("excludes overlapping local writes in either direction until the complete order is confirmed", () => {
  const edit = categoryCommandSchema.parse({
    command: "category.update",
    requestId: id(31),
    budgetId: budget,
    categoryId: id(7),
    expectedVersion: 1,
    patch: { name: "Current income" },
  });
  expect(categoryMutationsOverlap(command, edit)).toBe(true);
  expect(categoryMutationsOverlap(edit, command)).toBe(true);
  expect(categoryMutationsOverlap(command, { ...edit, budgetId: id(99) })).toBe(
    false,
  );
});
