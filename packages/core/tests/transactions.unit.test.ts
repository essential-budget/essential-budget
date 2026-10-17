import { describe, expect, it } from "vitest";
import {
  transactionCommandSchema,
  transactionEntitySchema,
  transactionMutationResultSchema,
} from "../src/transactions.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const metadata = {
  createdAt: "2024-02-29T23:59:59.123Z",
  updatedAt: "2024-02-29T23:59:59.123Z",
  version: 1,
};
const transaction = {
  id: id(1),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  date: "2011-12-30",
  amount: 123,
  description: null,
  source: "manual",
  sourceIdentity: null,
  receiptId: null,
  historyId: null,
  balanceState: "applied",
  ...metadata,
};
const schedule = {
  id: id(4),
  budgetId: id(2),
  flowId: id(3),
  amount: 123,
  kind: "one-time",
  oneTimeDate: "2011-12-30",
  startDate: null,
  endDate: null,
  intervalEvery: null,
  startingPosition: 1,
  weekdays: [],
  monthDays: [],
  resolvedPositions: [],
  deletedPositions: [],
  ...metadata,
};
const flow = {
  id: id(3),
  budgetId: id(2),
  name: "Synthetic flow",
  description: null,
  accountId: id(5),
  categoryId: id(6),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  sortOrder: "1",
  schedules: [schedule],
  ...metadata,
};
const account = {
  id: id(5),
  budgetId: id(2),
  name: "Synthetic account",
  description: null,
  balance: -123,
  type: "checking",
  iconName: null,
  sortOrder: "1",
  bankAccountId: null,
  lastModifiedBy: id(7),
  ...metadata,
};
const target = {
  requestId: id(8),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  expectedFlowVersion: 1,
};
const create = {
  ...target,
  command: "transaction.create",
  input: { date: "2011-12-30", amount: 123 },
};
const update = {
  ...target,
  command: "transaction.update",
  transactionId: id(1),
  expectedVersion: 1,
  patch: { amount: 456 },
};
const remove = {
  ...target,
  command: "transaction.delete",
  transactionId: id(1),
  expectedVersion: 1,
};
const flowEntry = { kind: "flow", entity: flow },
  accountEntry = { kind: "account", entity: account },
  transactionEntry = { kind: "transaction", entity: transaction };
const result = {
  requestId: id(8),
  scopeRevision: 1,
  entities: [flowEntry, accountEntry, transactionEntry],
  deleted: [],
};
describe("manual transaction trust boundaries", () => {
  it("requires full occurrence identity and explicit dates while normalizing nullable descriptions", () => {
    expect(transactionCommandSchema.parse(create)).toEqual({
      ...create,
      input: { ...create.input, description: null },
    });
    expect(transactionCommandSchema.parse(update)).toEqual(update);
    expect(transactionCommandSchema.parse(remove)).toEqual(remove);
    for (const patch of [
      { date: "2024-02-29" },
      { description: null },
      { description: "" },
      { amount: 0 },
      { amount: Number.MAX_SAFE_INTEGER },
    ])
      expect(
        transactionCommandSchema.safeParse({ ...update, patch }).success,
      ).toBe(true);
    for (const patch of [
      {},
      { amount: undefined },
      { date: null },
      { date: "2023-02-29" },
      { description: "x".repeat(1001) },
      { description: "\0" },
      { amount: -1 },
      { amount: 0.5 },
      { amount: Number.MAX_SAFE_INTEGER + 1 },
      { balanceState: "inert" },
      { source: "receipt" },
      { flowId: id(9) },
    ])
      expect(
        transactionCommandSchema.safeParse({ ...update, patch }).success,
      ).toBe(false);
    for (const patch of [
      { position: 0 },
      { position: 1.5 },
      { expectedFlowVersion: 0 },
      { expectedFlowVersion: "1" },
      { flowId: null },
      { scheduleId: "foreign" },
      { actorId: id(7) },
      { command: "transaction.resolve" },
    ])
      expect(
        transactionCommandSchema.safeParse({ ...create, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { id: id(1) },
      { historyId: id(9) },
      { balanceDelta: -123 },
      { amount: "123" },
      { date: "2024-02-29T00:00:00Z" },
    ])
      expect(
        transactionCommandSchema.safeParse({
          ...create,
          input: { ...create.input, ...patch },
        }).success,
      ).toBe(false);
    expect(
      transactionCommandSchema.safeParse({ ...remove, expectedVersion: 0 })
        .success,
    ).toBe(false);
  });
  it("preserves complete stored transaction nulls, dates, origins and posting states", () => {
    expect(transactionEntitySchema.parse(transaction)).toEqual(transaction);
    for (const source of ["manual", "bank-reconciled", "receipt"])
      for (const balanceState of ["inert", "deferred", "applied"])
        expect(
          transactionEntitySchema.safeParse({
            ...transaction,
            source,
            balanceState,
            flowId: null,
            receiptId: id(9),
            sourceIdentity: id(10),
            historyId: id(11),
          }).success,
        ).toBe(true);
    for (const patch of [
      { amount: -1 },
      { amount: 0.1 },
      { source: "forged" },
      { balanceState: "unknown" },
      { date: "2011-12-30T00:00:00Z" },
      { scheduleId: null },
      { description: undefined },
      { version: 0 },
      { liveScheduleId: id(4) },
    ])
      expect(
        transactionEntitySchema.safeParse({ ...transaction, ...patch }).success,
      ).toBe(false);
  });
  it("validates coherent committed upserts and deletion tombstones with zero, one or two changed accounts", () => {
    expect(transactionMutationResultSchema.parse(result)).toEqual(result);
    expect(
      transactionMutationResultSchema.safeParse({
        ...result,
        entities: [flowEntry, transactionEntry],
      }).success,
    ).toBe(true);
    expect(
      transactionMutationResultSchema.safeParse({
        ...result,
        entities: [
          ...result.entities,
          { kind: "account", entity: { ...account, id: id(12) } },
        ],
      }).success,
    ).toBe(true);
    expect(
      transactionMutationResultSchema.safeParse({
        ...result,
        entities: [flowEntry],
        deleted: [{ kind: "transaction", id: id(1), version: 2 }],
      }).success,
    ).toBe(true);
    for (const entities of [
      [],
      [accountEntry, transactionEntry],
      [flowEntry, flowEntry, transactionEntry],
      [flowEntry],
      [flowEntry, transactionEntry, transactionEntry],
      [flowEntry, accountEntry, accountEntry, transactionEntry],
      [
        flowEntry,
        { kind: "account", entity: { ...account, budgetId: id(9) } },
        transactionEntry,
      ],
      [
        flowEntry,
        { kind: "transaction", entity: { ...transaction, flowId: id(9) } },
      ],
      [
        flowEntry,
        { kind: "transaction", entity: { ...transaction, scheduleId: id(9) } },
      ],
      [
        flowEntry,
        { kind: "transaction", entity: { ...transaction, budgetId: id(9) } },
      ],
    ])
      expect(
        transactionMutationResultSchema.safeParse({ ...result, entities })
          .success,
      ).toBe(false);
    expect(
      transactionMutationResultSchema.safeParse({
        ...result,
        deleted: [{ kind: "transaction", id: id(9), version: 2 }],
      }).success,
    ).toBe(false);
    expect(
      transactionMutationResultSchema.safeParse({
        ...result,
        entities: [
          flowEntry,
          ...[5, 12, 13].map((n) => ({
            kind: "account",
            entity: { ...account, id: id(n) },
          })),
        ],
        deleted: [{ kind: "transaction", id: id(1), version: 2 }],
      }).success,
    ).toBe(false);
    expect(
      transactionMutationResultSchema.safeParse({ ...result, scopeRevision: 0 })
        .success,
    ).toBe(false);
  });
});
