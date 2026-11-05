import { describe, expect, it } from "vitest";
import {
  budgetCommandSchema,
  budgetEntitySchema,
  budgetMutationResultSchema,
  budgetListResultSchema,
  budgetNameSchema,
  matchesBudgetReceipt,
} from "../src/budgets.js";

const id = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const entity = {
  id,
  name: "Synthetic budget",
  currency: "JPY",
  receiptsFirst: false,
  shareDetailsVisibleToAll: false,
  sharingMode: "personal",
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

describe("explicit sample budget admission", () => {
  const sample = {
    command: "budget.sample",
    requestId,
    input: {
      name: "Synthetic sample",
      currency: "JPY",
      language: "es",
      startDate: "2028-02-29",
    },
  };
  const receipt = {
    requestId,
    entities: [
      { kind: "budget", entity: { ...entity, name: "Synthetic sample" } },
    ],
    deleted: [],
    scopeRevision: 2,
  };
  it("requires explicit valid language, currency and date with no caller-owned graph or identity", () => {
    expect(budgetCommandSchema.parse(sample)).toEqual(sample);
    for (const patch of [
      { language: "fr" },
      { startDate: "2027-02-29" },
      { startDate: "9999-12-02" },
      { startDate: "2028-02-29T00:00:00Z" },
      { currency: "ZZZ" },
      { balance: 1 },
      { categories: [] },
      { actorId: id },
      { themeId: id },
    ])
      expect(
        budgetCommandSchema.safeParse({
          ...sample,
          input: { ...sample.input, ...patch },
        }).success,
      ).toBe(false);
    expect(
      budgetCommandSchema.safeParse({
        ...sample,
        input: { name: "Synthetic sample", currency: "JPY" },
      }).success,
    ).toBe(false);
  });
  it("accepts only the correlated newly owned sample in the requested currency and name", () => {
    expect(matchesBudgetReceipt(sample, receipt)).toBe(true);
    for (const patch of [
      { version: 2 },
      { permission: "edit" },
      { name: "Different" },
      { currency: "USD" },
    ])
      expect(
        matchesBudgetReceipt(sample, {
          ...receipt,
          entities: [
            {
              kind: "budget",
              entity: { ...receipt.entities[0]!.entity, ...patch },
            },
          ],
        }),
      ).toBe(false);
    expect(
      matchesBudgetReceipt(sample, {
        ...receipt,
        entities: [],
        deleted: [{ kind: "budget", id, version: 1 }],
      }),
    ).toBe(false);
  });
});

it("requires persisted grouping on current reads and keeps historical receipts exact", () => {
  const { sharingMode, ...legacyEntity } = entity;
  expect(sharingMode).toBe("personal");
  const legacy = {
    requestId,
    entities: [{ kind: "budget", entity: legacyEntity }],
    deleted: [],
    scopeRevision: 1,
  };
  expect(budgetMutationResultSchema.parse(legacy)).toEqual(legacy);
  expect(budgetEntitySchema.safeParse(legacyEntity).success).toBe(false);
  expect(
    budgetListResultSchema.safeParse({
      scopeRevision: 1,
      budgets: [legacyEntity],
    }).success,
  ).toBe(false);
  for (const sharingMode of ["personal", "shared"])
    expect(
      budgetListResultSchema.parse({
        scopeRevision: 1,
        budgets: [{ ...entity, sharingMode }],
      }).budgets[0]?.sharingMode,
    ).toBe(sharingMode);
  for (const sharingMode of ["public", null, true, "owner"])
    expect(
      budgetMutationResultSchema.safeParse({
        ...legacy,
        entities: [{ kind: "budget", entity: { ...entity, sharingMode } }],
      }).success,
    ).toBe(false);
  expect(
    budgetCommandSchema.safeParse({
      ...update,
      patch: { sharingMode: "shared" },
    }).success,
  ).toBe(false);
});
