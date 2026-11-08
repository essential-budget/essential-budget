import { describe, expect, it } from "vitest";
import {
  categoryCommandSchema,
  categoryEntitySchema,
  categoryMutationResultSchema,
} from "../src/categories.js";
const id = "00000000-0000-4000-8000-000000000001";
const create = {
  command: "category.create",
  requestId: id,
  budgetId: id,
  input: { name: " Synthetic category ", type: "expense" },
};
const update = {
  command: "category.update",
  requestId: id,
  budgetId: id,
  categoryId: id,
  expectedVersion: 1,
  patch: { parentId: null },
};
const entity = {
  id,
  budgetId: id,
  name: "Synthetic category",
  type: "expense",
  description: null,
  parentId: null,
  iconName: null,
  sortOrder: "1",
  createdAt: "2026-10-17T00:00:00.000Z",
  updatedAt: "2026-10-17T00:00:00.000Z",
  version: 1,
};

describe("strict category metadata and structural command contracts", () => {
  it("normalizes creation with explicit types and nullable defaults", () => {
    expect(categoryCommandSchema.parse(create)).toEqual({
      ...create,
      input: {
        name: "Synthetic category",
        type: "expense",
        description: null,
        iconName: null,
        parentId: null,
      },
    });
    expect(
      categoryCommandSchema.parse({
        ...create,
        input: {
          ...create.input,
          type: "transfer",
          parentId: id,
          sortOrder: "0.00000000000000001",
        },
      }),
    ).toMatchObject({
      input: {
        type: "transfer",
        parentId: id,
        sortOrder: "0.00000000000000001",
      },
    });
    for (const input of [
      { name: "Synthetic" },
      { ...create.input, type: "E" },
      { ...create.input, name: " " },
      { ...create.input, parentId: "foreign" },
      { ...create.input, children: [] },
      { ...create.input, actorId: id },
      { ...create.input, paletteIndex: 1 },
      { ...create.input, balance: 1 },
      { ...create.input, sortOrder: 1 },
    ])
      expect(
        categoryCommandSchema.safeParse({ ...create, input }).success,
      ).toBe(false);
  });
  it("distinguishes nullable clearing and omission while requiring a safe version", () => {
    expect(categoryCommandSchema.parse(update)).toEqual(update);
    expect(
      categoryCommandSchema.parse({
        ...update,
        patch: { description: "", iconName: null },
      }),
    ).toMatchObject({ patch: { description: "", iconName: null } });
    for (const patch of [
      {},
      { name: undefined },
      { name: null },
      { type: null },
      { parentId: id },
      { children: [] },
      { version: 2 },
    ])
      expect(
        categoryCommandSchema.safeParse({ ...update, patch }).success,
      ).toBe(false);
    for (const value of [
      { ...update, expectedVersion: 0 },
      { ...update, expectedVersion: 0.5 },
      { ...update, categoryId: "missing" },
      { ...update, actorId: id },
      { ...update, command: "category.delete" },
    ])
      expect(categoryCommandSchema.safeParse(value).success).toBe(false);
  });
  it("requires complete nonrecursive committed entities", () => {
    expect(categoryEntitySchema.parse(entity)).toEqual(entity);
    const result = {
      requestId: id,
      entities: [{ kind: "category", entity }],
      deleted: [],
      scopeRevision: 1,
    };
    expect(categoryMutationResultSchema.parse(result)).toEqual(result);
    for (const patch of [
      { parentId: undefined },
      { parentId: id },
      { name: " untrimmed " },
      { children: [] },
      { createdAt: "2026-10-17" },
      { sortOrder: 1 },
    ])
      expect(
        categoryEntitySchema.safeParse({ ...entity, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { entities: [] },
      { deleted: [{ id }] },
      { scopeRevision: 0 },
    ])
      expect(
        categoryMutationResultSchema.safeParse({ ...result, ...patch }).success,
      ).toBe(false);
  });
});
