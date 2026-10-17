import { describe, expect, it } from "vitest";
import {
  occurrenceCommandSchema,
  occurrenceChangeEntitySchema,
  occurrenceMutationResultSchema,
} from "../src/occurrence-changes.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const metadata = {
  createdAt: "2024-02-29T23:59:59.123Z",
  updatedAt: "2024-02-29T23:59:59.123Z",
  version: 1,
};
const target = {
  requestId: id(1),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  expectedFlowVersion: 1,
};
const update = {
  ...target,
  command: "occurrence.update",
  expectedVersion: null,
  patch: { name: { operation: "set", value: " Synthetic override " } },
};
const reset = { ...target, command: "occurrence.reset", expectedVersion: 1 };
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
  description: "Synthetic description",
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
  balance: 100,
  type: "checking",
  iconName: null,
  sortOrder: "1",
  bankAccountId: null,
  lastModifiedBy: id(7),
  ...metadata,
};
const change = {
  id: id(8),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  ...metadata,
};
const flowEntry = { kind: "flow", entity: flow },
  changeEntry = { kind: "occurrence-change", entity: change },
  accountEntry = { kind: "account", entity: account };
const result = {
  requestId: id(1),
  scopeRevision: 1,
  entities: [flowEntry, changeEntry],
  deleted: [],
};
const values = {
  name: "Synthetic override",
  description: null,
  accountId: id(9),
  categoryId: id(10),
  transferToAccountId: null,
  amount: Number.MAX_SAFE_INTEGER,
  sortOrder: "0.0000000000000000001",
  status: "pending",
  payOnDate: "2011-12-30",
  paidDate: null,
};
describe("explicit occurrence overrides and committed financial results", () => {
  it("distinguishes explicit nullable values from inheritance for every field", () => {
    expect(occurrenceCommandSchema.parse(update)).toMatchObject({
      patch: { name: { operation: "set", value: "Synthetic override" } },
    });
    for (const [key, value] of Object.entries(values)) {
      expect(
        occurrenceCommandSchema.safeParse({
          ...update,
          patch: { [key]: { operation: "set", value } },
        }).success,
      ).toBe(true);
      expect(
        occurrenceCommandSchema.safeParse({
          ...update,
          expectedVersion: 1,
          patch: { [key]: { operation: "inherit" } },
        }).success,
      ).toBe(true);
    }
    expect(occurrenceCommandSchema.parse(reset)).toEqual(reset);
    for (const patch of [
      {},
      { name: undefined },
      { name: "plain" },
      { name: { operation: "set", value: null } },
      { description: { operation: "set" } },
      { description: { operation: "inherit", value: null } },
      { amount: { operation: "set", value: -1 } },
      { amount: { operation: "set", value: 0.5 } },
      { amount: { operation: "set", value: Number.MAX_SAFE_INTEGER + 1 } },
      { status: { operation: "set", value: "resolved" } },
      { status: { operation: "set", value: "deleted" } },
      { payOnDate: { operation: "set", value: "2023-02-29" } },
      { actualAmount: { operation: "set", value: 1 } },
      { balanceDelta: { operation: "set", value: -1 } },
    ])
      expect(
        occurrenceCommandSchema.safeParse({ ...update, patch }).success,
      ).toBe(false);
    for (const value of [
      { ...update, expectedVersion: 0 },
      { ...update, expectedVersion: undefined },
      { ...reset, expectedVersion: null },
      { ...reset, patch: {} },
      { ...update, expectedFlowVersion: 0 },
      { ...update, position: 0 },
      { ...update, actorId: id(7) },
    ])
      expect(occurrenceCommandSchema.safeParse(value).success).toBe(false);
  });
  it("preserves absent overrides, explicit nulls and complete stable entity metadata", () => {
    expect(occurrenceChangeEntitySchema.parse(change)).toEqual(change);
    expect(
      occurrenceChangeEntitySchema.parse({ ...change, ...values }),
    ).toEqual({ ...change, ...values });
    for (const patch of [
      { name: " untrimmed " },
      { description: "x".repeat(1001) },
      { amount: -1 },
      { accountId: null },
      { payOnDate: "2024-02-29T00:00:00Z" },
      { status: "resolved" },
      { position: 0 },
      { version: 0 },
      { transactions: [] },
      { actualAmount: 1 },
    ])
      expect(
        occurrenceChangeEntitySchema.safeParse({ ...change, ...patch }).success,
      ).toBe(false);
  });
  it("validates scoped changes, reset tombstones and up to four changed accounts", () => {
    expect(occurrenceMutationResultSchema.parse(result)).toEqual(result);
    expect(
      occurrenceMutationResultSchema.safeParse({
        ...result,
        entities: [
          ...result.entities,
          ...[5, 9, 10, 11].map((n) => ({
            kind: "account",
            entity: { ...account, id: id(n) },
          })),
        ],
      }).success,
    ).toBe(true);
    expect(
      occurrenceMutationResultSchema.safeParse({
        ...result,
        entities: [flowEntry, accountEntry],
        deleted: [{ kind: "occurrence-change", id: id(8), version: 2 }],
      }).success,
    ).toBe(true);
    for (const entities of [
      [],
      [changeEntry],
      [flowEntry],
      [flowEntry, flowEntry, changeEntry],
      [flowEntry, changeEntry, changeEntry],
      [flowEntry, changeEntry, accountEntry, accountEntry],
      [
        flowEntry,
        changeEntry,
        { kind: "account", entity: { ...account, budgetId: id(9) } },
      ],
      [
        flowEntry,
        { kind: "occurrence-change", entity: { ...change, budgetId: id(9) } },
      ],
      [
        flowEntry,
        { kind: "occurrence-change", entity: { ...change, flowId: id(9) } },
      ],
      [
        flowEntry,
        { kind: "occurrence-change", entity: { ...change, scheduleId: id(9) } },
      ],
    ])
      expect(
        occurrenceMutationResultSchema.safeParse({ ...result, entities })
          .success,
      ).toBe(false);
    expect(
      occurrenceMutationResultSchema.safeParse({
        ...result,
        deleted: [{ kind: "occurrence-change", id: id(8), version: 2 }],
      }).success,
    ).toBe(false);
    expect(
      occurrenceMutationResultSchema.safeParse({
        ...result,
        entities: [
          flowEntry,
          ...[5, 9, 10, 11, 12].map((n) => ({
            kind: "account",
            entity: { ...account, id: id(n) },
          })),
        ],
        deleted: [{ kind: "occurrence-change", id: id(8), version: 2 }],
      }).success,
    ).toBe(false);
    expect(
      occurrenceMutationResultSchema.safeParse({ ...result, scopeRevision: 0 })
        .success,
    ).toBe(false);
  });
});
