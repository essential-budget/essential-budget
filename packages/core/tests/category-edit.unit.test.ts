import { expect, it } from "vitest";
import {
  categoryCommandSchema,
  categoryEntitySchema,
  categoryMutationResultSchema,
} from "../src/categories.js";
import { matchesCategoryReceipt } from "../src/category-receipt.js";
import {
  initialCategoryRecords,
  applyCategoryReceipt,
  optimisticCategoryRows,
  categoryMutationsOverlap,
} from "../src/category-state.js";
const id = "00000000-0000-4000-8000-000000000001";
const childId = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const root = categoryEntitySchema.parse({
  id,
  budgetId: id,
  name: "Parent",
  description: null,
  iconName: null,
  parentId: null,
  sortOrder: "1.00000000000000000001",
  type: "expense",
  version: 3,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
});
const child = { ...root, id: childId, parentId: id, name: "Child", version: 7 };
const raw = {
  command: "category.edit",
  requestId: third,
  budgetId: id,
  categoryId: id,
  expectedVersion: 3,
  input: {
    name: " Updated parent ",
    description: "Detail",
    iconName: "FolderKanban",
    type: "income",
    parentId: null,
  },
  children: [{ categoryId: childId, expectedVersion: 7 }],
};
const command = categoryCommandSchema.parse(raw);
if (command.command !== "category.edit")
  throw new Error("Invalid synthetic editor command");
const savedRoot = categoryEntitySchema.parse({
  ...root,
  ...command.input,
  version: 4,
});
const savedChild = categoryEntitySchema.parse({
  ...child,
  type: "income",
  version: 8,
});
const receipt = (entities = [savedRoot, savedChild]) => ({
  requestId: third,
  scopeRevision: 5,
  deleted: [],
  entities: entities.map((entity) => ({ kind: "category", entity })),
});
const state = initialCategoryRecords({
  budgetId: id,
  permission: "owner",
  scopeRevision: 4,
  items: [root, child],
});
it("validates complete root fields and distinct safe child versions without accepting derived fields", () => {
  expect(command.input.name).toBe("Updated parent");
  expect(categoryCommandSchema.parse({ ...raw, children: [] })).toMatchObject({
    children: [],
  });
  for (const patch of [
    { children: undefined },
    { children: null },
    { children: [{ categoryId: id, expectedVersion: 1 }] },
    { children: [raw.children[0], raw.children[0]] },
    { children: [{ categoryId: childId, expectedVersion: 0 }] },
    {
      children: [
        { categoryId: childId, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      ],
    },
    { children: [{ categoryId: childId, expectedVersion: 7, name: "Forged" }] },
    { input: { ...raw.input, parentId: id } },
    { input: { ...raw.input, sortOrder: "9" } },
    { input: { ...raw.input, description: undefined } },
    { actorId: id },
  ])
    expect(categoryCommandSchema.safeParse({ ...raw, ...patch }).success).toBe(
      false,
    );
});
it("accepts only nonempty unique same-budget committed entity sets", () => {
  expect(categoryMutationResultSchema.parse(receipt()).entities).toHaveLength(
    2,
  );
  for (const entities of [
    [],
    [savedRoot, savedRoot],
    [savedRoot, { ...savedChild, budgetId: third }],
  ])
    expect(
      categoryMutationResultSchema.safeParse(receipt(entities)).success,
    ).toBe(false);
});
it("correlates every root field and child identity, parent, type and next version independently of receipt order", () => {
  expect(matchesCategoryReceipt(command, receipt())).toBe(true);
  expect(
    matchesCategoryReceipt(command, receipt([savedChild, savedRoot])),
  ).toBe(true);
  for (const entities of [
    [savedChild],
    [savedRoot],
    [savedRoot, savedChild, { ...savedRoot, id: third }],
    [{ ...savedRoot, id: third }, savedChild],
    [{ ...savedRoot, version: 3 }, savedChild],
    [{ ...savedRoot, name: "Unapplied" }, savedChild],
    [{ ...savedRoot, description: null }, savedChild],
    [{ ...savedRoot, iconName: null }, savedChild],
    [{ ...savedRoot, type: "expense" as const }, savedChild],
    [{ ...savedRoot, parentId: third }, savedChild],
    [savedRoot, { ...savedChild, id: third }],
    [savedRoot, { ...savedChild, version: 7 }],
    [savedRoot, { ...savedChild, parentId: null }],
    [savedRoot, { ...savedChild, type: "expense" as const }],
  ])
    expect(matchesCategoryReceipt(command, receipt(entities))).toBe(false);
  expect(
    matchesCategoryReceipt(
      { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
      receipt(),
    ),
  ).toBe(false);
  expect(
    matchesCategoryReceipt(
      {
        ...command,
        children: [
          { categoryId: childId, expectedVersion: Number.MAX_SAFE_INTEGER },
        ],
      },
      receipt(),
    ),
  ).toBe(false);
  expect(
    matchesCategoryReceipt({ ...command, children: [] }, receipt([savedRoot])),
  ).toBe(true);
});
it("keeps existing create and metadata update receipts strictly single-entity", () => {
  const create = {
    command: "category.create",
    requestId: third,
    budgetId: id,
    input: { name: "Parent", type: "expense" },
  };
  const update = {
    command: "category.update",
    requestId: third,
    budgetId: id,
    categoryId: id,
    expectedVersion: 3,
    patch: { name: "Updated parent" },
  };
  expect(
    matchesCategoryReceipt(create, receipt([{ ...root, version: 1 }])),
  ).toBe(true);
  expect(
    matchesCategoryReceipt(create, receipt([{ ...root, version: 1 }, child])),
  ).toBe(false);
  expect(matchesCategoryReceipt(update, receipt([savedRoot]))).toBe(true);
  expect(matchesCategoryReceipt(update, receipt())).toBe(false);
});
it("previews a coherent subtree while preserving exact ranks, child metadata and all committed versions", () => {
  const rows = optimisticCategoryRows(state, [{ command, status: "saving" }]);
  expect(rows[0]).toMatchObject({
    ...command.input,
    version: 3,
    sortOrder: root.sortOrder,
    pending: "saving",
  });
  expect(rows[1]).toMatchObject({
    name: "Child",
    description: null,
    iconName: null,
    parentId: id,
    type: "income",
    version: 7,
    pending: "saving",
  });
  expect(state.rows).toEqual([root, child]);
  const confirmed = applyCategoryReceipt(state, receipt());
  expect(confirmed.rows).toEqual([savedRoot, savedChild]);
  expect(confirmed).toMatchObject({ readRevision: 4, scopeRevision: 5 });
  expect(
    optimisticCategoryRows({ ...state, rows: [root] }, [
      { command, status: "uncertain" },
    ]),
  ).toHaveLength(1);
  expect(
    optimisticCategoryRows({ ...state, rows: [] }, [
      { command, status: "saving" },
    ]),
  ).toEqual([]);
});
it("blocks overlapping parent and child requests in both directions while allowing unrelated categories", () => {
  const update = categoryCommandSchema.parse({
    command: "category.update",
    requestId: id,
    budgetId: id,
    categoryId: childId,
    expectedVersion: 7,
    patch: { name: "Other" },
  });
  if (update.command !== "category.update")
    throw new Error("Invalid synthetic child update");
  const create = categoryCommandSchema.parse({
    command: "category.create",
    requestId: id,
    budgetId: id,
    input: { name: "New", type: "expense" },
  });
  expect(categoryMutationsOverlap(command, update)).toBe(true);
  expect(categoryMutationsOverlap(update, command)).toBe(true);
  expect(
    categoryMutationsOverlap(command, { ...update, categoryId: third }),
  ).toBe(false);
  expect(
    categoryMutationsOverlap(command, { ...update, budgetId: third }),
  ).toBe(false);
  expect(categoryMutationsOverlap(command, create)).toBe(false);
  expect(categoryMutationsOverlap(create, create)).toBe(true);
});
