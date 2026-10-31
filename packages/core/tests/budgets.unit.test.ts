import { describe, expect, it } from "vitest";
import {
  budgetCommandSchema,
  budgetEntitySchema,
  budgetMutationResultSchema,
  budgetListResultSchema,
  budgetNameSchema,
} from "../src/budgets.js";

const id = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const entity = {
  id,
  name: "Synthetic budget",
  currency: "JPY",
  receiptsFirst: false,
  shareDetailsVisibleToAll: false,
  isAiGenerated: false,
  themeId: null,
  iconSetId: null,
  permission: "owner",
  createdAt: "2026-10-17T00:00:00.000Z",
  updatedAt: "2026-10-17T00:00:00.000Z",
  version: 1,
};
const create = {
  command: "budget.create",
  requestId,
  input: { name: " Synthetic budget ", currency: "JPY" },
};
const update = {
  command: "budget.update",
  requestId,
  budgetId: id,
  expectedVersion: 1,
  patch: { name: "Synthetic renamed" },
};

describe("strict budget commands and committed results", () => {
  it("normalizes names, counts Unicode characters and rejects unsupported text", () => {
    expect(
      budgetNameSchema.parse("\ufeff\u00a0 Synthetic café's 🥕 \u3000"),
    ).toBe("Synthetic café's 🥕");
    expect(budgetNameSchema.parse("🥕".repeat(200))).toBe("🥕".repeat(200));
    for (const value of [
      "🥕".repeat(201),
      "",
      " \t\n",
      "a\0b",
      "a\ud800b",
      "a\udc00b",
      null,
      1,
    ])
      expect(budgetNameSchema.safeParse(value).success).toBe(false);
    expect(
      budgetEntitySchema.safeParse({ ...entity, name: " unnormalized " })
        .success,
    ).toBe(false);
  });

  it("requires explicit currency and applies defaults only on creation", () => {
    expect(budgetCommandSchema.parse(create)).toEqual({
      ...create,
      input: {
        name: "Synthetic budget",
        currency: "JPY",
        receiptsFirst: false,
        shareDetailsVisibleToAll: false,
      },
    });
    expect(
      budgetCommandSchema.parse({
        ...create,
        input: {
          name: "Synthetic budget",
          currency: "BHD",
          receiptsFirst: true,
          shareDetailsVisibleToAll: true,
        },
      }),
    ).toMatchObject({
      input: {
        currency: "BHD",
        receiptsFirst: true,
        shareDetailsVisibleToAll: true,
      },
    });
    for (const input of [
      { name: "Synthetic budget" },
      { name: "Synthetic budget", currency: "usd" },
      { name: "Synthetic budget", currency: "ZZZ" },
      { ...create.input, id },
      { ...create.input, actorId: id },
      { ...create.input, permission: "owner" },
      { ...create.input, version: 1 },
      { ...create.input, isAiGenerated: true },
      { ...create.input, receiptsFirst: null },
      { ...create.input, themeId: id },
    ])
      expect(budgetCommandSchema.safeParse({ ...create, input }).success).toBe(
        false,
      );
  });

  it("preserves omitted patch fields and requires a safe expected version", () => {
    expect(budgetCommandSchema.parse(update)).toEqual(update);
    expect(
      budgetCommandSchema.parse({ ...update, patch: { receiptsFirst: false } }),
    ).toMatchObject({ patch: { receiptsFirst: false } });
    expect(
      budgetCommandSchema.parse({
        command: "budget.delete",
        requestId,
        budgetId: id,
        expectedVersion: Number.MAX_SAFE_INTEGER,
      }),
    ).toMatchObject({ expectedVersion: Number.MAX_SAFE_INTEGER });
    for (const patch of [
      {},
      { name: undefined },
      { name: null },
      { currency: null },
      { receiptsFirst: null },
      { unknown: 1 },
    ])
      expect(budgetCommandSchema.safeParse({ ...update, patch }).success).toBe(
        false,
      );
    for (const expectedVersion of [
      0,
      -1,
      0.5,
      Number.MAX_SAFE_INTEGER + 1,
      "1",
      null,
    ])
      expect(
        budgetCommandSchema.safeParse({ ...update, expectedVersion }).success,
      ).toBe(false);
    for (const value of [
      { ...update, actorId: id },
      { ...create, expectedVersion: 1 },
      { ...update, budgetId: "foreign" },
      { ...update, requestId: "request" },
      { ...update, command: "budget.replace" },
    ])
      expect(budgetCommandSchema.safeParse(value).success).toBe(false);
  });

  it("accepts exactly one committed entity or deletion with complete server metadata", () => {
    expect(budgetEntitySchema.parse(entity)).toEqual(entity);
    const result = {
      requestId,
      entities: [{ kind: "budget", entity }],
      deleted: [],
      scopeRevision: 1,
    };
    expect(budgetMutationResultSchema.parse(result)).toEqual(result);
    const deleted = { kind: "budget", id, version: 2 };
    expect(
      budgetMutationResultSchema.parse({
        ...result,
        entities: [],
        deleted: [deleted],
      }),
    ).toMatchObject({ deleted: [deleted] });
    for (const patch of [
      { entities: [] },
      { deleted: [deleted] },
      { entities: [result.entities[0], result.entities[0]] },
      { scopeRevision: 0 },
      { actorId: id },
    ])
      expect(
        budgetMutationResultSchema.safeParse({ ...result, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { permission: "administrator" },
      { themeId: undefined },
      { currency: "ZZZ" },
      { createdAt: "2026-10-17" },
      { version: 0 },
      { balance: 1 },
    ])
      expect(
        budgetEntitySchema.safeParse({ ...entity, ...patch }).success,
      ).toBe(false);
  });
});

it("validates authorized collection snapshots and rejects duplicate or malformed entities", () => {
  expect(
    budgetListResultSchema.parse({ scopeRevision: 0, budgets: [] }).budgets,
  ).toEqual([]);
  expect(
    budgetListResultSchema.parse({ scopeRevision: 5, budgets: [entity] })
      .budgets,
  ).toEqual([entity]);
  for (const input of [
    { scopeRevision: -1, budgets: [] },
    { scopeRevision: 0, budgets: [entity, entity] },
    { scopeRevision: 0, budgets: [{ ...entity, permission: "administrator" }] },
    { scopeRevision: 0, budgets: [], secret: true },
  ])
    expect(budgetListResultSchema.safeParse(input).success).toBe(false);
});
