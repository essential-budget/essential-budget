import { describe, expect, it } from "vitest";
import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
} from "../src/resolutions.js";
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
const history = {
  id: id(1),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  status: "resolved",
  dueDate: "2011-12-30",
  payOnDate: "2011-12-30",
  paidDate: "2011-12-30",
  name: "Synthetic history",
  description: null,
  amount: -100,
  budgetedAmount: 123,
  accountId: id(5),
  categoryId: id(6),
  transferToAccountId: null,
  accountSnapshot: {
    id: id(5),
    name: "Synthetic account",
    type: "checking",
    iconName: null,
  },
  categorySnapshot: {
    id: id(6),
    name: "Synthetic category",
    type: "expense",
    iconName: "basket",
    parent: null,
    paletteIndex: 0,
  },
  transferSnapshot: null,
  scheduleSnapshot: {
    id: id(4),
    flowId: id(3),
    amount: 123,
    timing: {
      kind: "one-time",
      oneTimeDate: "2011-12-30",
      startingPosition: 1,
      endDate: null,
    },
  },
  changeId: null,
  trackActuals: false,
  transactionIds: [],
  createdAt: "2026-10-03T12:00:00.000Z",
  updatedAt: "2026-10-03T12:00:00.000Z",
  version: 1,
};

const transaction = {
  id: id(9),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  date: "2011-12-30",
  amount: 100,
  description: null,
  source: "manual",
  sourceIdentity: null,
  receiptId: null,
  historyId: history.id,
  balanceState: "applied",
  ...metadata,
};
const openFlowEntry = { kind: "flow", entity: flow };
const flowEntry = {
    kind: "flow",
    entity: { ...flow, schedules: [{ ...schedule, resolvedPositions: [1] }] },
  },
  historyEntry = { kind: "history", entity: history },
  accountEntry = { kind: "account", entity: account },
  transactionEntry = { kind: "transaction", entity: transaction };
const result = {
  requestId: id(1),
  scopeRevision: 1,
  entities: [flowEntry, historyEntry],
  deleted: [],
};
const undone = {
  ...result,
  entities: [openFlowEntry],
  deleted: [{ kind: "history", id: history.id, version: 2 }],
};
describe("authoritative resolution and restoration contracts", () => {
  it("requires explicit paid-date and reversal choices without accepting computed amounts", () => {
    const resolve = {
      ...target,
      command: "occurrence.resolve",
      paidDate: "2011-12-30",
    };
    const skip = { ...target, command: "occurrence.skip" };
    const undo = {
      ...target,
      command: "occurrence.unresolve",
      historyId: history.id,
      expectedVersion: 1,
      reverseBalance: true,
    };
    for (const value of [
      resolve,
      { ...resolve, paidDate: null },
      skip,
      undo,
      { ...undo, reverseBalance: false },
    ])
      expect(resolutionCommandSchema.parse(value)).toEqual(value);
    for (const value of [
      { ...resolve, paidDate: undefined },
      { ...resolve, paidDate: "2023-02-29" },
      { ...resolve, amount: 1 },
      { ...resolve, actualAmount: 1 },
      { ...resolve, accountId: id(8) },
      { ...resolve, actorId: id(8) },
      { ...skip, paidDate: null },
      { ...undo, reverseBalance: undefined },
      { ...undo, reverseBalance: 1 },
      { ...undo, expectedVersion: 0 },
      { ...undo, historyId: null },
      { ...resolve, position: 0 },
      { ...resolve, expectedFlowVersion: Number.MAX_SAFE_INTEGER + 1 },
    ])
      expect(resolutionCommandSchema.safeParse(value).success).toBe(false);
  });
  it("accepts complete history and restored payment results with preserved identities", () => {
    for (const value of [
      result,
      undone,
      { ...result, entities: [flowEntry, historyEntry, accountEntry] },
      {
        ...result,
        entities: [
          flowEntry,
          {
            kind: "history",
            entity: { ...history, transactionIds: [transaction.id] },
          },
          transactionEntry,
        ],
      },
      {
        ...undone,
        entities: [
          openFlowEntry,
          { kind: "transaction", entity: { ...transaction, historyId: null } },
        ],
      },
      {
        ...result,
        entities: [
          {
            kind: "flow",
            entity: {
              ...flow,
              schedules: [{ ...schedule, deletedPositions: [1] }],
            },
          },
          { kind: "history", entity: { ...history, status: "deleted" } },
        ],
      },
    ])
      expect(resolutionMutationResultSchema.parse(value)).toEqual(value);
  });
  it("rejects duplicate roots, inconsistent history and foreign account membership", () => {
    for (const value of [
      { ...result, entities: [historyEntry] },
      { ...result, entities: [flowEntry, flowEntry, historyEntry] },
      { ...result, entities: [flowEntry] },
      { ...result, deleted: undone.deleted },
      {
        ...result,
        entities: [flowEntry, historyEntry, accountEntry, accountEntry],
      },
      {
        ...result,
        entities: [
          flowEntry,
          historyEntry,
          { ...accountEntry, entity: { ...account, budgetId: id(99) } },
        ],
      },
      {
        ...result,
        entities: [
          flowEntry,
          historyEntry,
          ...[5, 10, 11].map((n) => ({
            kind: "account",
            entity: { ...account, id: id(n) },
          })),
        ],
      },
      {
        ...result,
        entities: [
          flowEntry,
          { ...historyEntry, entity: { ...history, flowId: null } },
        ],
      },
      {
        ...result,
        entities: [
          { ...flowEntry, entity: { ...flow, schedules: [] } },
          historyEntry,
        ],
      },
    ])
      expect(resolutionMutationResultSchema.safeParse(value).success).toBe(
        false,
      );
  });
  it("requires every archived payment to match the history identity and transaction list", () => {
    const archived = {
      ...result,
      entities: [
        flowEntry,
        {
          kind: "history",
          entity: { ...history, transactionIds: [transaction.id] },
        },
        transactionEntry,
      ],
    };
    for (const patch of [
      { flowId: null },
      { scheduleId: id(99) },
      { historyId: null },
      { position: 2 },
      { id: id(10) },
    ])
      expect(
        resolutionMutationResultSchema.safeParse({
          ...archived,
          entities: [
            ...archived.entities.slice(0, 2),
            { kind: "transaction", entity: { ...transaction, ...patch } },
          ],
        }).success,
      ).toBe(false);
    expect(
      resolutionMutationResultSchema.safeParse({
        ...result,
        entities: [flowEntry, historyEntry, transactionEntry],
      }).success,
    ).toBe(false);
    const otherSchedule = { ...schedule, id: id(11) };
    expect(
      resolutionMutationResultSchema.safeParse({
        ...archived,
        entities: [
          {
            kind: "flow",
            entity: {
              ...flow,
              schedules: [
                { ...schedule, resolvedPositions: [1] },
                otherSchedule,
              ],
            },
          },
          archived.entities[1],
          {
            kind: "transaction",
            entity: { ...transaction, scheduleId: otherSchedule.id },
          },
        ],
      }).success,
    ).toBe(false);
  });
  it("requires archived history to be closed and restored payments to be open in the returned flow", () => {
    for (const closed of [
      { resolvedPositions: [], deletedPositions: [] },
      { resolvedPositions: [], deletedPositions: [1] },
    ])
      expect(
        resolutionMutationResultSchema.safeParse({
          ...result,
          entities: [
            {
              kind: "flow",
              entity: { ...flow, schedules: [{ ...schedule, ...closed }] },
            },
            historyEntry,
          ],
        }).success,
      ).toBe(false);
    expect(
      resolutionMutationResultSchema.safeParse({
        ...result,
        entities: [
          flowEntry,
          { kind: "history", entity: { ...history, status: "deleted" } },
        ],
      }).success,
    ).toBe(false);
    for (const closed of [
      { resolvedPositions: [1], deletedPositions: [] },
      { resolvedPositions: [], deletedPositions: [1] },
    ])
      expect(
        resolutionMutationResultSchema.safeParse({
          ...undone,
          entities: [
            {
              kind: "flow",
              entity: {
                ...flow,
                schedules: [
                  { ...schedule, id: id(11) },
                  { ...schedule, ...closed },
                ],
              },
            },
            {
              kind: "transaction",
              entity: { ...transaction, historyId: null },
            },
          ],
        }).success,
      ).toBe(false);
  });
  it("requires restored payments to be unlinked and belong to one occurrence", () => {
    const restored = { ...transaction, historyId: null };
    for (const second of [
      { ...restored, id: id(10), historyId: history.id },
      { ...restored, id: id(10), position: 2 },
      { ...restored, id: id(10), scheduleId: id(11) },
    ])
      expect(
        resolutionMutationResultSchema.safeParse({
          ...undone,
          entities: [
            {
              kind: "flow",
              entity: {
                ...flow,
                schedules: [schedule, { ...schedule, id: id(11) }],
              },
            },
            { kind: "transaction", entity: restored },
            { kind: "transaction", entity: second },
          ],
        }).success,
      ).toBe(false);
    expect(
      resolutionMutationResultSchema.safeParse({
        ...undone,
        entities: [
          openFlowEntry,
          { kind: "transaction", entity: restored },
          { kind: "transaction", entity: { ...restored, id: id(10) } },
        ],
      }).success,
    ).toBe(true);
  });
});
