import {
  createBudgetCollectionSession,
  type BudgetCollectionSessionOptions,
} from "./budget-collection-session.js";
import { createBudgetOccurrenceCollection } from "./budget-occurrence-collection.js";
import type { DataAdapter } from "./data-adapter.js";
import type { OccurrenceMutationJournal } from "./occurrence-journal.js";

/** Reuse active financial lifetime, durable mutation ownership and read-cursor reconciliation. */
export function createBudgetOccurrenceSession(
  input: BudgetCollectionSessionOptions & {
    data: Pick<DataAdapter, "readBudgetOccurrences" | "readChanges"> &
      Partial<
        Pick<
          DataAdapter,
          | "mutateOccurrence"
          | "mutateResolution"
          | "mutateTransaction"
          | "mutateOccurrenceSave"
          | "mutateOccurrenceMove"
          | "mutateOccurrenceBatch"
          | "mutateHistoryDeletion"
          | "mutateFlowCategoryReplacement"
          | "mutateFlowAccountReplacement"
        >
      >;
    journal?(budgetId: string): OccurrenceMutationJournal;
  },
) {
  return createBudgetCollectionSession({
    ...input,
    createCollection(entry, lifetime) {
      return createBudgetOccurrenceCollection({
        context: input.context,
        lifetime,
        data: input.data,
        ...(input.journal ? { journal: input.journal(entry.budgetId) } : {}),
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
