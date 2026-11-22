import {
  budgetOccurrencesSchema,
  type BudgetOccurrences,
} from "../src/budget-occurrences.js";
import { historyEntitySchema } from "../src/history.js";
import { id, monthly } from "./fixtures.js";

export const metadata = {
  budgetId: id(20),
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
export const window = { from: null, until: "2026-01-15", locale: "en-US" };
export function snapshot(): BudgetOccurrences {
  return budgetOccurrencesSchema.parse({
    budgetId: id(20),
    permission: "view",
    scopeRevision: 7,
    accounts: [
      {
        ...metadata,
        ...labels,
        id: id(3),
        type: "checking",
        balance: 1000,
        bankAccountId: null,
        lastModifiedBy: null,
      },
    ],
    categories: [
      { ...metadata, ...labels, id: id(4), type: "expense", parentId: null },
    ],
    flows: [
      {
        ...metadata,
        id: id(1),
        name: "Synthetic current",
        description: null,
        sortOrder: "1",
        accountId: id(3),
        categoryId: id(4),
        transferToAccountId: null,
        autoPay: false,
        showProgress: true,
        spansPeriod: false,
        bankDescription: null,
        schedules: [
          {
            ...metadata,
            id: id(2),
            flowId: id(1),
            amount: 100,
            ...monthly(),
            oneTimeDate: null,
            weekdays: [],
            resolvedPositions: [],
            deletedPositions: [],
          },
        ],
      },
    ],
    changes: [],
    openTransactions: [],
    history: [],
  });
}
export function payment(
  number = 80,
  patch: Partial<BudgetOccurrences["openTransactions"][number]> = {},
): BudgetOccurrences["openTransactions"][number] {
  return {
    ...metadata,
    id: id(number),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    date: "2026-01-01",
    amount: 25,
    description: null,
    source: "manual",
    sourceIdentity: null,
    receiptId: null,
    historyId: null,
    balanceState: "applied",
    ...patch,
  };
}
export function history() {
  return historyEntitySchema.parse({
    ...metadata,
    id: id(90),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    status: "resolved",
    dueDate: "2026-01-01",
    payOnDate: "2025-12-31",
    paidDate: "2026-01-01",
    name: "Synthetic frozen",
    description: null,
    amount: -75,
    budgetedAmount: 100,
    accountId: id(3),
    categoryId: id(4),
    transferToAccountId: null,
    accountSnapshot: {
      id: id(3),
      name: "Synthetic original account",
      type: "checking",
      iconName: null,
    },
    categorySnapshot: {
      id: id(4),
      name: "Synthetic original category",
      type: "expense",
      iconName: null,
      parent: null,
      paletteIndex: null,
    },
    transferSnapshot: null,
    scheduleSnapshot: {
      id: id(2),
      flowId: id(1),
      amount: 100,
      timing: monthly(),
    },
    changeId: null,
    trackActuals: true,
    transactionIds: [id(70)],
  });
}
