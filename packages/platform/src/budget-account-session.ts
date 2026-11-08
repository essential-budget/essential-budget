import { platformError } from "@essential-budget/core/errors";
import { createAccountCollection } from "./account-collection.js";
import type { AccountMutationJournal } from "./account-journal.js";
import {
  createBudgetCollectionSession,
  type BudgetCollectionSessionOptions,
} from "./budget-collection-session.js";
import type { DataAdapter } from "./data-adapter.js";

/** Bind accounts and durable recovery to the shared financial lifetime. */
export function createBudgetAccountSession(
  input: BudgetCollectionSessionOptions & {
    data: Pick<DataAdapter, "listAccounts" | "mutateAccount" | "readChanges">;
    journal?(budgetId: string): AccountMutationJournal;
  },
) {
  return createBudgetCollectionSession({
    ...input,
    createCollection(entry, lifetime) {
      return createAccountCollection({
        context: input.context,
        lifetime,
        data: input.data,
        initial: {
          budgetId: entry.budgetId,
          permission: entry.permission,
          scopeRevision: entry.scopeRevision,
          items: [...entry.accounts],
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
export type BudgetAccountSession = ReturnType<
  typeof createBudgetAccountSession
>;
