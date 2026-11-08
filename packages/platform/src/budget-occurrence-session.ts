import {
  createBudgetCollectionSession,
  type BudgetCollectionSessionOptions,
} from "./budget-collection-session.js";
import { createBudgetOccurrenceCollection } from "./budget-occurrence-collection.js";
import type { DataAdapter } from "./data-adapter.js";

/** Reuse active financial lifetime and reconciliation for complete Planner inputs. */
export function createBudgetOccurrenceSession(
  input: BudgetCollectionSessionOptions & {
    data: Pick<DataAdapter, "readBudgetOccurrences" | "readChanges">;
  },
) {
  return createBudgetCollectionSession({
    ...input,
    createCollection(entry, lifetime) {
      return createBudgetOccurrenceCollection({
        context: input.context,
        lifetime,
        data: input.data,
        initial: {
          budgetId: entry.budgetId,
          permission: entry.permission,
          scopeRevision: entry.scopeRevision,
        },
      });
    },
  });
}
export type BudgetOccurrenceSession = ReturnType<
  typeof createBudgetOccurrenceSession
>;
