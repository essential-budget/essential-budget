import { platformError } from "@essential-budget/core/errors";
import { createCategoryCollection } from "./category-collection.js";
import type { CategoryMutationJournal } from "./category-journal.js";
import {
  createBudgetCollectionSession,
  type BudgetCollectionSessionOptions,
} from "./budget-collection-session.js";
import type { DataAdapter } from "./data-adapter.js";

/** Bind categories and durable recovery to the shared financial lifetime. */
export function createBudgetCategorySession(
  input: BudgetCollectionSessionOptions & {
    data: Pick<
      DataAdapter,
      "listCategories" | "mutateCategory" | "readChanges"
    >;
    journal?(budgetId: string): CategoryMutationJournal;
  },
) {
  return createBudgetCollectionSession({
    ...input,
    createCollection(entry, lifetime) {
      return createCategoryCollection({
        context: input.context,
        lifetime,
        data: input.data,
        initial: {
          budgetId: entry.budgetId,
          permission: entry.permission,
          scopeRevision: entry.scopeRevision,
          items: [...entry.categories],
        },
        journal: input.journal?.(entry.budgetId) ?? {
          read() {
            throw platformError("capability_unavailable");
          },
          put() {
            throw platformError("capability_unavailable");
          },
          remove() {
            throw platformError("capability_unavailable");
          },
        },
      });
    },
  });
}
export type BudgetCategorySession = ReturnType<
  typeof createBudgetCategorySession
>;
