import { describe, expect, it } from "vitest";
import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
  type OccurrenceSaveResult,
} from "../src/occurrence-save.js";
import { occurrenceChangeEntitySchema } from "../src/occurrence-changes.js";
import {
  target,
  result as transactionResult,
} from "./transaction-receipt-fixture.js";
import { metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const create = {
  operation: "create",
  operationId: id(901),
  input: { date: "2026-01-01", amount: 25 },
};
const update = {
  operation: "update",
  operationId: id(902),
  transactionId: id(81),
  expectedVersion: 1,
  patch: { description: null },
};
const remove = {
  operation: "delete",
  operationId: id(903),
  transactionId: id(82),
  expectedVersion: 1,
};
const command = {
  ...target,
  command: "occurrence.save",
  change: null,
  transactions: [create, update, remove],
};
const change = {
  operation: "update",
  expectedVersion: null,
  patch: {
    name: { operation: "set", value: "  Synthetic event  " },
    transferToAccountId: { operation: "set", value: null },
  },
};
const changeEntity = () =>
  occurrenceChangeEntitySchema.parse({
    ...metadata,
    id: id(70),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    name: "Synthetic event",
  });
const result = () =>
  occurrenceSaveResultSchema.parse({
    ...transactionResult(),
    created: [{ operationId: id(901), transactionId: id(80) }],
  });
const payment = (value: OccurrenceSaveResult) =>
  value.entities.find((row) => row.kind === "transaction")!.entity;
const flow = (value: OccurrenceSaveResult) =>
  value.entities.find((row) => row.kind === "flow")!.entity;

describe("atomic occurrence save command", () => {
  it("validates explicit mixed operations and normalizes only the existing command fields", () => {
    const input = freeze({ ...command, change });
    const parsed = occurrenceSaveCommandSchema.parse(input);
    expect(parsed.change).toMatchObject({
      patch: {
        name: { value: "Synthetic event" },
        transferToAccountId: { value: null },
      },
    });
    expect(parsed.transactions[0]).toMatchObject({
      input: { description: null, amount: 25 },
    });
    expect(parsed.transactions).toHaveLength(3);
    expect(parsed.change).not.toBe(input.change);
    expect(input.change.patch.name.value).toBe("  Synthetic event  ");
  });
  it.each([change, { operation: "reset", expectedVersion: 1 }])(
    "allows field-only work %j",
    (value) => {
      expect(
        occurrenceSaveCommandSchema.safeParse({
          ...command,
          change: value,
          transactions: [],
        }).success,
      ).toBe(true);
    },
  );
  it.each([create, update, remove])(
    "allows one explicit payment operation %j",
    (value) => {
      expect(
        occurrenceSaveCommandSchema.safeParse({
          ...command,
          transactions: [value],
        }).success,
      ).toBe(true);
    },
  );
  it("allows more than the former commercial payment count without an item quota", () => {
    const transactions = Array.from({ length: 501 }, (_, index) => ({
      ...create,
      operationId: id(1000 + index),
    }));
    expect(
      occurrenceSaveCommandSchema.parse({ ...command, transactions })
        .transactions,
    ).toHaveLength(501);
  });
  it.each([
    null,
    { ...command, change: undefined },
    { ...command, transactions: [] },
    { ...command, unexpected: true },
    { ...command, expectedFlowVersion: 0 },
    { ...command, position: 0 },
    { ...command, requestId: "invalid" },
    { ...command, change: { operation: "reset", expectedVersion: null } },
    { ...command, change: { ...change, patch: {} } },
    { ...command, change: { ...change, extra: true } },
    {
      ...command,
      transactions: [{ ...create, input: { ...create.input, amount: -1 } }],
    },
    { ...command, transactions: [{ ...create, transactionId: id(80) }] },
    { ...command, transactions: [{ ...update, patch: {} }] },
    {
      ...command,
      transactions: [
        { ...remove, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      ],
    },
    { ...command, transactions: [{ ...remove, patch: { amount: 0 } }] },
    {
      ...command,
      transactions: [create, { ...update, operationId: create.operationId }],
    },
    {
      ...command,
      transactions: [
        update,
        { ...remove, transactionId: update.transactionId },
      ],
    },
  ])("refuses malformed, empty or repeated work", (input) => {
    expect(occurrenceSaveCommandSchema.safeParse(input).success).toBe(false);
  });
});

describe("atomic occurrence committed receipt", () => {
  it("retains actual generated identities without mutating the committed source", () => {
    const input = freeze(result());
    const parsed = occurrenceSaveResultSchema.parse(input);
    expect(parsed).toEqual(input);
    expect(parsed).not.toBe(input);
    expect(parsed.entities).not.toBe(input.entities);
  });
  it("accepts a mixed save and preserves IDs that belong to different entity kinds", () => {
    const input = result();
    input.entities.push({ kind: "occurrence-change", entity: changeEntity() });
    input.entities.push({
      kind: "transaction",
      entity: { ...payment(input), id: id(81), version: 2 },
    });
    input.deleted = [{ kind: "transaction", id: id(70), version: 2 }];
    expect(occurrenceSaveResultSchema.parse(input)).toEqual(input);
  });
  it("accepts field-only, reset-only and payment-deletion replies without invented mappings", () => {
    for (const mode of ["field", "reset", "delete"]) {
      const input = result();
      input.entities = input.entities.filter((row) => row.kind === "flow");
      input.created = [];
      if (mode === "field")
        input.entities.push({
          kind: "occurrence-change",
          entity: changeEntity(),
        });
      else
        input.deleted = [
          {
            kind: mode === "reset" ? "occurrence-change" : "transaction",
            id: id(70),
            version: 2,
          },
        ];
      expect(occurrenceSaveResultSchema.parse(input)).toEqual(input);
    }
  });
  it("accepts multiple create mappings in any receipt order", () => {
    const input = result();
    input.entities.push({
      kind: "transaction",
      entity: { ...payment(input), id: id(81) },
    });
    input.created.unshift({ operationId: id(902), transactionId: id(81) });
    expect(occurrenceSaveResultSchema.parse(input)).toEqual(input);
  });
  const reject = (mutate: (input: OccurrenceSaveResult) => void) => {
    const input = result();
    mutate(input);
    expect(occurrenceSaveResultSchema.safeParse(input).success).toBe(false);
  };
  it("refuses a missing or repeated parent flow", () => {
    reject((input) => {
      input.entities = input.entities.filter((row) => row.kind !== "flow");
    });
    reject((input) => {
      input.entities.push({
        kind: "flow",
        entity: { ...flow(input), id: id(99), schedules: [] },
      });
    });
  });
  it("refuses more than one customization transition", () => {
    reject((input) => {
      input.entities.push({
        kind: "occurrence-change",
        entity: changeEntity(),
      });
      input.deleted.push({ kind: "occurrence-change", id: id(71), version: 2 });
    });
    reject((input) => {
      input.deleted = [
        { kind: "occurrence-change", id: id(70), version: 2 },
        { kind: "occurrence-change", id: id(71), version: 2 },
      ];
    });
  });
  it("bounds actual old/new posting account membership and refuses foreign rows", () => {
    reject((input) => {
      const original = input.entities.find(
        (row) => row.kind === "account",
      )!.entity;
      for (let n = 10; n < 14; n++)
        input.entities.push({
          kind: "account",
          entity: { ...original, id: id(n) },
        });
    });
    reject((input) => {
      payment(input).budgetId = id(99);
    });
  });
  it("refuses repeated upserts, repeated deletions and conflicting row transitions", () => {
    reject((input) => {
      input.entities.push({ kind: "transaction", entity: payment(input) });
    });
    reject((input) => {
      input.deleted = [
        { kind: "transaction", id: id(81), version: 2 },
        { kind: "transaction", id: id(81), version: 3 },
      ];
    });
    reject((input) => {
      input.deleted = [{ kind: "transaction", id: id(80), version: 2 }];
    });
  });
  it("refuses detached or foreign flow/schedule payment targets", () => {
    reject((input) => {
      payment(input).flowId = null;
    });
    reject((input) => {
      payment(input).flowId = id(99);
    });
    reject((input) => {
      payment(input).scheduleId = id(99);
    });
    reject((input) => {
      input.entities.push({
        kind: "occurrence-change",
        entity: { ...changeEntity(), scheduleId: id(99) },
      });
    });
  });
  it.each([
    { source: "receipt" },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { historyId: id(99) },
    { balanceState: "deferred" },
  ])("refuses modified protected payment rows %j", (patch) => {
    const input = result();
    const entities = input.entities.map((row) =>
      row.kind === "transaction"
        ? { ...row, entity: { ...row.entity, ...patch } }
        : row,
    );
    expect(
      occurrenceSaveResultSchema.safeParse({ ...input, entities }).success,
    ).toBe(false);
  });
  it("refuses missing, orphaned, repeated and noninitial creation mappings", () => {
    reject((input) => {
      input.created = [];
    });
    reject((input) => {
      input.created[0]!.transactionId = id(99);
    });
    reject((input) => {
      payment(input).version = 2;
    });
    reject((input) => {
      input.entities.push({
        kind: "transaction",
        entity: { ...payment(input), id: id(81), version: 2 },
      });
      input.created[0]!.transactionId = id(81);
    });
    reject((input) => {
      input.entities.push({
        kind: "transaction",
        entity: { ...payment(input), id: id(81) },
      });
      input.created.push({ operationId: id(901), transactionId: id(81) });
    });
    reject((input) => {
      input.entities.push({
        kind: "transaction",
        entity: { ...payment(input), id: id(81) },
      });
      input.created.push({ operationId: id(902), transactionId: id(80) });
    });
  });
  it("rejects missing receipt metadata and unknown contract fields", () => {
    for (const patch of [
      { created: undefined },
      { requestId: "invalid" },
      { scopeRevision: 0 },
      { entities: [] },
      { unexpected: true },
    ])
      expect(
        occurrenceSaveResultSchema.safeParse({ ...result(), ...patch }).success,
      ).toBe(false);
  });
});
