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
