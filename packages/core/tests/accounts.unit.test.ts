import { describe, expect, it } from "vitest";
import {
  accountCommandSchema,
  accountEntitySchema,
  accountMutationEntrySchema,
  accountMutationResultSchema,
  calculateAccountTotals,
} from "../src/accounts.js";
import { databaseTextSchema, sortRankSchema } from "../src/entity-fields.js";
import { sumMinorUnits } from "../src/primitives.js";

const id = "00000000-0000-4000-8000-000000000001";
const create = {
  command: "account.create",
  requestId: id,
  budgetId: id,
  input: { name: " Synthetic account ", balance: 0 },
};
const target = {
  requestId: id,
  budgetId: id,
  accountId: id,
  expectedVersion: 1,
};
const entity = {
  id,
  budgetId: id,
  name: "Synthetic account",
  description: null,
  balance: 0,
  iconName: null,
  type: "checking",
  sortOrder: "1",
  bankAccountId: null,
  lastModifiedBy: id,
  createdAt: "2026-10-17T00:00:00.000Z",
  updatedAt: "2026-10-17T00:00:00.000Z",
  version: 1,
};

describe("complete account command and result boundaries", () => {
  it("preserves authoritative before-balances without changing old receipts or stored accounts", () => {
    const original = { kind: "account", entity };
    expect(accountMutationEntrySchema.parse(original)).toEqual(original);
    for (const balanceBefore of [
      -Number.MAX_SAFE_INTEGER,
      -100,
      0,
      100,
      Number.MAX_SAFE_INTEGER,
    ]) {
      const entry = { ...original, balanceBefore };
      expect(accountMutationEntrySchema.parse(entry)).toEqual(entry);
      expect(
        accountMutationResultSchema.parse({
          requestId: id,
          scopeRevision: 1,
          entities: [entry],
          deleted: [],
        }).entities,
      ).toEqual([entry]);
    }
    for (const balanceBefore of [
      null,
      "1",
      0.1,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        accountMutationEntrySchema.safeParse({ ...original, balanceBefore })
          .success,
      ).toBe(false);
    expect(
      accountMutationEntrySchema.safeParse({ ...original, balanceAfter: 100 })
        .success,
    ).toBe(false);
    expect(
      accountEntitySchema.safeParse({ ...entity, balanceBefore: 100 }).success,
    ).toBe(false);
  });

  it("normalizes creation while preserving explicit nullable fields and exact ranks", () => {
    expect(accountCommandSchema.parse(create)).toEqual({
      ...create,
      input: {
        name: "Synthetic account",
        balance: 0,
        type: "checking",
        description: null,
        iconName: null,
      },
    });
    expect(
      accountCommandSchema.parse({
        ...create,
        input: {
          ...create.input,
          type: "savings",
          description: "🥕".repeat(1000),
          iconName: "custom:synthetic",
          sortOrder: "0." + "0".repeat(59) + "1",
        },
      }),
    ).toMatchObject({
      input: { type: "savings", description: "🥕".repeat(1000) },
    });
    expect(databaseTextSchema.parse("")).toBe("");
    for (const value of ["a\0b", "a\ud800b", "a\udc00b"])
      expect(databaseTextSchema.safeParse(value).success).toBe(false);
    for (const sortOrder of ["-0", "1.0", "0." + "0".repeat(60) + "1", 1, null])
      expect(sortRankSchema.safeParse(sortOrder).success).toBe(false);
    for (const input of [
      { ...create.input, description: "🥕".repeat(1001) },
      { ...create.input, name: " " },
      { ...create.input, type: "loan" },
      { ...create.input, bankAccountId: id },
      { ...create.input, lastModifiedBy: id },
      { ...create.input, version: 1 },
      { ...create.input, balance: 0.5 },
      { ...create.input, balance: "1" },
      { name: "Synthetic" },
    ])
      expect(accountCommandSchema.safeParse({ ...create, input }).success).toBe(
        false,
      );
  });

  it("separates metadata from versioned absolute balance adjustment", () => {
    const update = {
      command: "account.update",
      ...target,
      patch: { description: null, iconName: "" },
    };
    expect(accountCommandSchema.parse(update)).toEqual(update);
    expect(
      accountCommandSchema.parse({
        command: "account.adjustBalance",
        ...target,
        input: { balance: -Number.MAX_SAFE_INTEGER },
      }),
    ).toMatchObject({ input: { balance: -Number.MAX_SAFE_INTEGER } });
    for (const patch of [
      {},
      { name: undefined },
      { balance: 1 },
      { bankAccountId: null },
      { type: null },
      { sortOrder: null },
    ])
      expect(accountCommandSchema.safeParse({ ...update, patch }).success).toBe(
        false,
      );
    for (const value of [
      { ...update, expectedVersion: 0 },
      { ...update, actorId: id },
      { command: "account.adjustBalance", ...target, input: { delta: 1 } },
      {
        command: "account.adjustBalance",
        ...target,
        input: { balance: Number.MAX_SAFE_INTEGER + 1 },
      },
      { command: "account.delete", ...target },
    ])
      expect(accountCommandSchema.safeParse(value).success).toBe(false);
  });

  it("requires one complete versioned editor save without accepting rank or server fields", () => {
    const edit = {
      command: "account.edit",
      ...target,
      input: {
        name: " Synthetic edited account ",
        description: null,
        iconName: "custom:synthetic",
        type: "savings",
        balance: -250,
      },
    };
    expect(accountCommandSchema.parse(edit)).toEqual({
      ...edit,
      input: { ...edit.input, name: "Synthetic edited account" },
    });
    for (const input of [
      ...Object.keys(edit.input).map((field) =>
        Object.fromEntries(
          Object.entries(edit.input).filter(([key]) => key !== field),
        ),
      ),
      { ...edit.input, sortOrder: "1" },
      { ...edit.input, bankAccountId: id },
      { ...edit.input, lastModifiedBy: id },
      { ...edit.input, balance: 0.5 },
      { ...edit.input, balance: Number.MAX_SAFE_INTEGER + 1 },
      { ...edit.input, type: "loan" },
      { ...edit.input, description: 0 },
    ])
      expect(accountCommandSchema.safeParse({ ...edit, input }).success).toBe(
        false,
      );
    expect(
      accountCommandSchema.safeParse({ ...edit, expectedVersion: 0 }).success,
    ).toBe(false);
  });

  it("requires complete server metadata and a single account result", () => {
    expect(accountEntitySchema.parse(entity)).toEqual(entity);
    const result = {
      requestId: id,
      entities: [{ kind: "account", entity }],
      deleted: [],
      scopeRevision: 1,
    };
    expect(accountMutationResultSchema.parse(result)).toEqual(result);
    for (const patch of [
      { entities: [] },
      { deleted: [{ id }] },
      { scopeRevision: 0 },
    ])
      expect(
        accountMutationResultSchema.safeParse({ ...result, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { name: " untrimmed " },
      { description: undefined },
      { bankAccountId: undefined },
      { balance: 0.5 },
      { sortOrder: 1 },
      { createdAt: "2026-10-17" },
      { version: 0 },
    ])
      expect(
        accountEntitySchema.safeParse({ ...entity, ...patch }).success,
      ).toBe(false);
  });
});

describe("exact unordered account totals", () => {
  it("preserves cancellation regardless of row order and checks each final group", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    expect(calculateAccountTotals([])).toEqual({
      checking: 0,
      savings: 0,
      total: 0,
    });
    const input = [
      { type: "checking" as const, balance: maximum },
      { type: "checking" as const, balance: 1 },
      { type: "checking" as const, balance: -1 },
      { type: "savings" as const, balance: -maximum },
    ];
    expect(calculateAccountTotals(input)).toEqual({
      checking: maximum,
      savings: -maximum,
      total: 0,
    });
    expect(calculateAccountTotals([...input].reverse())).toEqual(
      calculateAccountTotals(input),
    );
    for (const values of [
      [maximum, 1, -1],
      [maximum, -1, 1],
      [-maximum, -1, 1],
      [-maximum, 1, -1],
    ])
      expect(sumMinorUnits(values)).toBe(values[0]);
    for (const accounts of [
      [
        { type: "checking" as const, balance: maximum },
        { type: "checking" as const, balance: 1 },
      ],
      [
        { type: "savings" as const, balance: -maximum },
        { type: "savings" as const, balance: -1 },
      ],
      [
        { type: "checking" as const, balance: maximum },
        { type: "savings" as const, balance: 1 },
      ],
    ])
      expect(() => calculateAccountTotals(accounts)).toThrow("amount_overflow");
    expect(() =>
      calculateAccountTotals([{ type: "checking", balance: 0.5 }]),
    ).toThrow();
    expect(input[0]?.balance).toBe(maximum);
  });
});
