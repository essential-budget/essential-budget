import {
  budgetOccurrencesSchema,
  type SessionContext,
} from "@essential-budget/core";

export const budgetId = "00000000-0000-4000-8000-000000000020";
export const otherBudgetId = "00000000-0000-4000-8000-000000000021";
export const context: SessionContext = {
  connectionId: "00000000-0000-4000-8000-000000000001",
  instanceId: "00000000-0000-4000-8000-000000000002",
  userId: "00000000-0000-4000-8000-000000000003",
  generation: 1,
  mode: "hosted",
};
export function occurrenceSnapshot(revision = 4, target = budgetId) {
  return budgetOccurrencesSchema.parse({
    budgetId: target,
    permission: "view",
    scopeRevision: revision,
    accounts: [],
    categories: [],
    flows: [],
    changes: [],
    openTransactions: [],
    history: [],
  });
}

/** Complete synthetic current data for mutation and durable-recovery controls. */
export function populatedOccurrenceSnapshot() {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const metadata = {
    budgetId,
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    version: 1,
  };
  const labels = {
    name: "Synthetic current",
    description: null,
    sortOrder: "1",
    iconName: null,
  };
  return budgetOccurrencesSchema.parse({
    ...occurrenceSnapshot(),
    permission: "owner",
    accounts: [
      {
        ...metadata,
        ...labels,
        id: id(30),
        type: "checking",
        balance: 1000,
        bankAccountId: null,
        lastModifiedBy: null,
      },
    ],
    categories: [
      { ...metadata, ...labels, id: id(40), type: "expense", parentId: null },
    ],
    flows: [
      {
        ...metadata,
        id: id(50),
        name: "Synthetic current",
        description: null,
        sortOrder: "1",
        accountId: id(30),
        categoryId: id(40),
        transferToAccountId: null,
        autoPay: false,
        showProgress: false,
        spansPeriod: false,
        bankDescription: null,
        schedules: [
          {
            ...metadata,
            id: id(60),
            flowId: id(50),
            amount: 100,
            kind: "one-time",
            oneTimeDate: "2026-01-01",
            startDate: null,
            endDate: null,
            startingPosition: 1,
            intervalEvery: null,
            weekdays: [],
            monthDays: [],
            resolvedPositions: [],
            deletedPositions: [],
          },
        ],
      },
    ],
    changes: [
      {
        ...metadata,
        id: id(70),
        flowId: id(50),
        scheduleId: id(60),
        position: 1,
        name: "Synthetic override",
        description: null,
        amount: 0,
        transferToAccountId: null,
      },
    ],
  });
}
