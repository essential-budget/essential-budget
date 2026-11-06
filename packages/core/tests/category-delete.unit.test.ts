import { expect, it } from "vitest";
import {
  categoryCommandSchema,
  categoryMutationResultSchema,
  type CategoryEntity,
} from "../src/categories.js";
import { matchesCategoryReceipt } from "../src/category-receipt.js";
import {
  initialCategoryRecords,
  applyCategoryRead,
  applyCategoryReceipt,
  revokeCategoryRecords,
  optimisticCategoryRows,
  categoryMutationResource,
  categoryMutationsOverlap,
} from "../src/category-state.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const category: CategoryEntity = {
  id: id(2),
  budgetId: id(1),
  version: 3,
  name: "Synthetic original",
  description: null,
  iconName: null,
  type: "expense",
  parentId: null,
  sortOrder: "1",
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
};
const replacement = {
  ...category,
  id: id(3),
  version: 7,
  name: "Synthetic replacement",
  sortOrder: "2",
};
const request = {
  command: "category.delete",
  requestId: id(4),
  budgetId: id(1),
  categoryId: id(2),
  expectedVersion: 3,
  expectedScopeRevision: 9,
  replacement: { categoryId: id(3), expectedVersion: 7 },
};
const tombstone = { kind: "category", id: id(2), budgetId: id(1), version: 4 };
const deleted = {
  requestId: id(4),
  entities: [],
  deleted: [tombstone],
  scopeRevision: 10,
};
const read = (items = [category, replacement], scopeRevision = 8) => ({
  budgetId: id(1),
  permission: "owner",
  scopeRevision,
  items,
});
const upsert = (entity: CategoryEntity, scopeRevision = 9) => ({
  requestId: id(4),
  entities: [{ kind: "category", entity }],
  deleted: [],
  scopeRevision,
});
it("requires the exact reviewed category, budget revision and explicit replacement choice", () => {
  expect(categoryCommandSchema.parse(request)).toEqual(request);
  expect(
    categoryCommandSchema.parse({
      ...request,
      replacement: null,
      expectedScopeRevision: 0,
    }),
  ).toMatchObject({ replacement: null });
  for (const patch of [
    { replacement: undefined },
    { replacement: { categoryId: id(2), expectedVersion: 3 } },
    { replacement: { categoryId: id(3), expectedVersion: 0 } },
    {
      replacement: { categoryId: id(3), expectedVersion: 7, moveHistory: true },
    },
    { expectedScopeRevision: -1 },
    { expectedScopeRevision: 0.5 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { expectedVersion: 0 },
    { affectedFlows: 0 },
  ])
    expect(
      categoryCommandSchema.safeParse({ ...request, ...patch }).success,
    ).toBe(false);
});
it("accepts only one complete category tombstone without unrelated entity claims", () => {
  expect(categoryMutationResultSchema.parse(deleted)).toEqual(deleted);
  for (const result of [
    { ...deleted, deleted: [] },
    { ...deleted, deleted: [tombstone, tombstone] },
    { ...deleted, deleted: [{ ...tombstone, budgetId: undefined }] },
    { ...deleted, deleted: [{ ...tombstone, version: 0 }] },
    { ...deleted, entities: upsert(replacement).entities },
  ])
    expect(categoryMutationResultSchema.safeParse(result).success).toBe(false);
});
it("correlates the deletion to the exact command, target, version and revision", () => {
  expect(matchesCategoryReceipt(request, deleted)).toBe(true);
  expect(
    matchesCategoryReceipt({ ...request, replacement: null }, deleted),
  ).toBe(true);
  for (const patch of [
    { expectedVersion: Number.MAX_SAFE_INTEGER },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER },
    { requestId: id(9) },
    { budgetId: id(8) },
    { categoryId: id(7) },
    { expectedVersion: 2 },
    { expectedScopeRevision: 8 },
  ])
    expect(matchesCategoryReceipt({ ...request, ...patch }, deleted)).toBe(
      false,
    );
  expect(matchesCategoryReceipt(request, upsert(replacement))).toBe(false);
  for (const command of [
    {
      command: "category.update",
      requestId: id(4),
      budgetId: id(1),
      categoryId: id(3),
      expectedVersion: 7,
      patch: { name: replacement.name },
    },
    {
      command: "category.reorder",
      requestId: id(4),
      budgetId: id(1),
      categoryId: id(3),
      type: "expense",
      order: [{ categoryId: id(3), expectedVersion: 7, parentId: null }],
    },
  ])
    expect(matchesCategoryReceipt(command, deleted)).toBe(false);
});
it("keeps immutable tombstones against delayed receipts and resets them only on complete reads", () => {
  const initial = initialCategoryRecords(read());
  const removed = applyCategoryReceipt(initial, deleted);
  expect(removed.rows).toEqual([replacement]);
  expect(removed.tombstones).toEqual({ [category.id]: 4 });
  expect(Object.isFrozen(removed.tombstones)).toBe(true);
  expect(removed).toMatchObject({ scopeRevision: 10, readRevision: 8 });
  expect(initial.rows).toEqual([category, replacement]);
  expect(initial.tombstones).toEqual({});
  expect(applyCategoryReceipt(removed, upsert(category))).toBe(removed);
  expect(
    applyCategoryReceipt(removed, upsert({ ...category, version: 4 }, 10)),
  ).toBe(removed);
  expect(applyCategoryReceipt(removed, deleted)).toBe(removed);
  expect(applyCategoryRead(removed, read())).toBe(removed);
  const absent = applyCategoryReceipt(
    initialCategoryRecords(read([replacement])),
    deleted,
  );
  expect(absent.tombstones).toEqual({ [category.id]: 4 });
  expect(applyCategoryReceipt(absent, upsert(category))).toBe(absent);
  const newer = initialCategoryRecords(
    read([{ ...category, version: 5 }, replacement]),
  );
  expect(applyCategoryReceipt(newer, deleted)).toBe(newer);
  const current = applyCategoryRead(removed, read([replacement], 10));
  expect(current.tombstones).toEqual({});
  expect(applyCategoryReceipt(current, upsert(category))).toBe(current);
  expect(applyCategoryReceipt(current, deleted)).toBe(current);
  expect(revokeCategoryRecords(removed)).toMatchObject({
    permission: null,
    rows: [],
    tombstones: {},
  });
  expect(() =>
    applyCategoryReceipt(initial, {
      ...deleted,
      deleted: [{ ...tombstone, budgetId: id(9) }],
    }),
  ).toThrow("invalid_input");
});
it("hides only the pending deletion and reserves its reviewed collection against concurrent commands", () => {
  const initial = initialCategoryRecords(read());
  const command = categoryCommandSchema.parse(request);
  const other = categoryCommandSchema.parse({
    command: "category.update",
    requestId: id(6),
    budgetId: id(1),
    categoryId: id(3),
    expectedVersion: 7,
    patch: { name: "Changed" },
  });
  expect(categoryMutationResource(command)).toBe(id(2));
  expect(
    optimisticCategoryRows(initial, [{ command, status: "saving" }]).map(
      (row) => [row.id, row.version],
    ),
  ).toEqual([[id(3), 7]]);
  expect(initial.rows).toEqual([category, replacement]);
  expect(
    optimisticCategoryRows(initial, [
      { command: { ...command, budgetId: id(9) }, status: "uncertain" },
    ]),
  ).toHaveLength(2);
  expect(optimisticCategoryRows(initial, [])).toHaveLength(2);
  expect(
    optimisticCategoryRows(
      initialCategoryRecords({ ...read(), permission: "view" }),
      [{ command, status: "saving" }],
    ),
  ).toHaveLength(2);
  expect(categoryMutationsOverlap(command, other)).toBe(true);
  expect(categoryMutationsOverlap(other, command)).toBe(true);
  expect(categoryMutationsOverlap(command, { ...other, budgetId: id(9) })).toBe(
    false,
  );
});
