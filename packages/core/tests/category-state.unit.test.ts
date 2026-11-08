import { expect, it } from "vitest";
import {
  categoryCommandSchema,
  categoryEntitySchema,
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
} from "../src/category-state.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const entity: CategoryEntity = {
  id,
  budgetId: id,
  name: "Cash",
  description: null,
  iconName: null,
  type: "expense",
  sortOrder: "1",
  parentId: null,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  version: 1,
};
const create = categoryCommandSchema.parse({
  command: "category.create",
  requestId: id,
  budgetId: id,
  input: { name: " Cash ", type: "expense" },
});
const update = categoryCommandSchema.parse({
  command: "category.update",
  requestId: id,
  budgetId: id,
  categoryId: id,
  expectedVersion: 1,
  patch: { name: "Updated" },
});
const receipt = (category = entity, scopeRevision = 1) => ({
  requestId: id,
  entities: [{ kind: "category", entity: category }],
  deleted: [],
  scopeRevision,
});
const read = (items = [entity], scopeRevision = 0) => ({
  budgetId: id,
  permission: "owner",
  scopeRevision,
  items,
});

it("correlates every category action with scope, identity, version and normalized fields", () => {
  expect(matchesCategoryReceipt(create, receipt())).toBe(true);
  for (const [command, result] of [
    [{}, receipt()],
    [create, {}],
    [create, { ...receipt(), requestId: other }],
    [create, receipt({ ...entity, budgetId: other })],
    [create, receipt({ ...entity, version: 2 })],
    [create, receipt({ ...entity, parentId: other })],
    [create, receipt({ ...entity, name: "Other" })],
    [create, receipt({ ...entity, type: "income" })],
  ])
    expect(matchesCategoryReceipt(command, result)).toBe(false);
  const precise = {
    command: "category.create",
    requestId: id,
    budgetId: id,
    input: { name: "Cash", type: "expense", sortOrder: undefined },
  };
  expect(matchesCategoryReceipt(precise, receipt())).toBe(true);
  expect(
    matchesCategoryReceipt(
      { ...precise, input: { ...precise.input, sortOrder: "2" } },
      receipt(),
    ),
  ).toBe(false);
  const saved = { ...entity, name: "Updated", version: 2 };
  expect(matchesCategoryReceipt(update, receipt(saved))).toBe(true);
  for (const patch of [
    { id: other },
    { version: 1 },
    { name: "Cash" },
    { budgetId: other },
  ])
    expect(
      matchesCategoryReceipt(update, receipt({ ...saved, ...patch })),
    ).toBe(false);
  expect(
    matchesCategoryReceipt(
      { ...update, expectedVersion: Number.MAX_SAFE_INTEGER },
      receipt(saved),
    ),
  ).toBe(false);
  expect(
    matchesCategoryReceipt(
      { ...update, patch: { name: "Updated", description: undefined } },
      receipt(saved),
    ),
  ).toBe(true);
  expect(
    matchesCategoryReceipt(
      { ...update, patch: { description: "" } },
      receipt(saved),
    ),
  ).toBe(false);
});
it("orders detached immutable records with exact ranks and refuses foreign collections", () => {
  const input = read([
    { ...entity, id: other },
    {
      ...entity,
      sortOrder:
        "1.000000000000000000000000000000000000000000000000000000000001",
      id: third,
    },
    entity,
  ]);
  const state = initialCategoryRecords(input);
  expect(state.rows.map((row) => row.id)).toEqual([id, other, third]);
  input.items[0]!.name = "Changed input";
  expect(state.rows[1]?.name).toBe("Cash");
  expect(Object.isFrozen(state)).toBe(true);
  expect(Object.isFrozen(state.rows)).toBe(true);
  expect(Object.isFrozen(state.rows[0])).toBe(true);
  expect(() => initialCategoryRecords(read([entity, entity]))).toThrow();
  expect(() =>
    applyCategoryRead(state, { ...read([]), budgetId: other }),
  ).toThrow("invalid_input");
  expect(() =>
    applyCategoryReceipt(state, receipt({ ...entity, budgetId: other })),
  ).toThrow("invalid_input");
});
it("accepts out-of-order receipts per entity while fencing stale full reads and deleted-row replay", () => {
  const original = initialCategoryRecords(read());
  const second = applyCategoryReceipt(
    original,
    receipt({ ...entity, id: other }, 7),
  );
  expect(second).toMatchObject({ scopeRevision: 7, readRevision: 0 });
  const first = applyCategoryReceipt(
    second,
    receipt({ ...entity, version: 2, description: "Changed" }, 6),
  );
  expect(first.rows.map((row) => [row.id, row.description])).toEqual([
    [id, "Changed"],
    [other, null],
  ]);
  expect(
    applyCategoryReceipt(first, receipt({ ...entity, description: "Old" }, 8)),
  ).toBe(first);
  expect(applyCategoryRead(first, read([], 6))).toBe(first);
  const current = applyCategoryRead(first, read([], 7));
  expect(current).toMatchObject({
    rows: [],
    scopeRevision: 7,
    readRevision: 7,
  });
  expect(
    applyCategoryReceipt(current, receipt({ ...entity, version: 2 }, 6)),
  ).toBe(current);
  expect(
    applyCategoryReceipt(current, receipt({ ...entity, id: other }, 7)),
  ).toBe(current);
  const revoked = revokeCategoryRecords(first);
  expect(revoked).toMatchObject({ rows: [], permission: null });
  expect(
    applyCategoryReceipt(revoked, receipt({ ...entity, version: 3 }, 9)),
  ).toBe(revoked);
  expect(
    applyCategoryRead(revoked, { ...read([entity], 9), permission: "view" }),
  ).toMatchObject({ permission: "view", rows: [entity] });
  expect(original.rows[0]?.description).toBeNull();
});
it("keeps draft optimism separate from versions, metadata, authority and exact display order", () => {
  const state = initialCategoryRecords(
    read([
      { ...entity, sortOrder: "2" },
      { ...entity, id: third, sortOrder: "1" },
    ]),
  );
  const pending = [
    { command: create, status: "saving" as const },
    { command: { ...create, requestId: other }, status: "uncertain" as const },
    { command: update, status: "saving" as const },
    {
      command: categoryCommandSchema.parse({
        ...update,
        patch: { description: undefined, iconName: "pig" },
      }),
      status: "saving" as const,
    },
    { command: { ...update, categoryId: other }, status: "saving" as const },
    { command: { ...create, budgetId: other }, status: "saving" as const },
  ];
  const rows = optimisticCategoryRows(state, pending);
  expect(rows.map((row) => row.id)).toEqual([
    third,
    id,
    `pending:${id}`,
    `pending:${other}`,
  ]);
  expect(rows[1]).toMatchObject({
    name: "Updated",
    version: 1,
    description: null,
    iconName: "pig",
    pending: "saving",
  });
  expect(rows[2]).toMatchObject({
    name: "Cash",
    version: null,
    sortOrder: null,
    pending: "saving",
  });
  expect(Object.isFrozen(rows[1])).toBe(true);
  expect(Object.isFrozen(rows)).toBe(true);
  expect(state.rows.find((row) => row.id === id)?.name).toBe("Cash");
  const ranked = categoryCommandSchema.parse({
    ...create,
    input: { name: "Cash", type: "expense", sortOrder: "1" },
  });
  expect(
    optimisticCategoryRows(state, [
      { command: ranked, status: "saving" },
      ...pending.slice(0, 2),
    ]).map((row) => row.id),
  ).toEqual([third, id, `pending:${id}`, `pending:${other}`]);
  expect(
    optimisticCategoryRows(state, [{ command: ranked, status: "saving" }]).map(
      (row) => row.id,
    ),
  ).toEqual([third, `pending:${id}`, id]);
  expect(
    optimisticCategoryRows({ ...state, permission: "edit" }, pending)[1]?.name,
  ).toBe("Updated");
  expect(
    optimisticCategoryRows({ ...state, permission: "view" }, pending),
  ).toHaveLength(2);
  expect(optimisticCategoryRows(revokeCategoryRecords(state), pending)).toEqual(
    [],
  );
  expect(
    optimisticCategoryRows(state, [
      { command: create, status: "saving" },
      { command: { ...ranked, requestId: other }, status: "saving" },
    ]).map((row) => row.id),
  ).toEqual([third, `pending:${other}`, id, `pending:${id}`]);
  expect(categoryMutationResource(create)).toBe(`create:${id}`);
  expect(categoryMutationResource(update)).toBe(id);
});

it("validates complete two-level same-type parents without relying on tree rendering", () => {
  const child = { ...entity, id: other, name: "Synthetic child", parentId: id };
  expect(initialCategoryRecords(read([entity, child])).rows).toHaveLength(2);
  for (const rows of [
    [child],
    [entity, { ...child, type: "income" as const }],
    [entity, child, { ...child, id: third, parentId: other }],
    [{ ...entity, parentId: other }, child],
  ])
    expect(() => initialCategoryRecords(read(rows))).toThrow("invalid_input");
});
it("binds all submitted metadata and hierarchy fields without inventing committed versions", () => {
  const command = categoryCommandSchema.parse({
    ...update,
    patch: {
      name: "Updated",
      description: "Detail",
      iconName: "FolderKanban",
      parentId: other,
      type: "expense",
      sortOrder: "3",
    },
  });
  if (command.command !== "category.update")
    throw new Error("Invalid synthetic category update");
  const saved = categoryEntitySchema.parse({
    ...entity,
    ...command.patch,
    version: 2,
  });
  expect(matchesCategoryReceipt(command, receipt(saved))).toBe(true);
  for (const field of Object.keys(command.patch)) {
    const changed = {
      ...saved,
      [field]:
        field === "type"
          ? "income"
          : entity[field as keyof typeof command.patch],
    };
    expect(matchesCategoryReceipt(command, receipt(changed))).toBe(false);
  }
  const state = initialCategoryRecords(
    read([entity, { ...entity, id: other, name: "Synthetic parent" }]),
  );
  expect(
    optimisticCategoryRows(state, [{ command, status: "saving" }]).find(
      (row) => row.id === id,
    ),
  ).toMatchObject({ ...command.patch, version: 1, pending: "saving" });
  expect(state.rows[0]).toEqual(entity);
});
