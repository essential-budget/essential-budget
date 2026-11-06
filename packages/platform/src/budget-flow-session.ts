import { platformError } from "@essential-budget/core/errors";
import { createFlowCollection } from "./flow-collection.js";
import type { FlowMutationJournal } from "./flow-journal.js";
import {
  createBudgetCollectionSession,
  type BudgetCollectionSessionOptions,
} from "./budget-collection-session.js";
import type { DataAdapter } from "./data-adapter.js";

/** Bind flows and durable recovery to the shared financial lifetime. */
export function createBudgetFlowSession(
  input: BudgetCollectionSessionOptions & {
    data: Pick<DataAdapter, "listFlows" | "mutateFlow" | "readChanges">;
    journal?(budgetId: string): FlowMutationJournal;
  },
) {
  return createBudgetCollectionSession({
    ...input,
    createCollection(entry, lifetime) {
      return createFlowCollection({
        context: input.context,
        lifetime,
        data: input.data,
        initial: {
          budgetId: entry.budgetId,
          permission: entry.permission,
          scopeRevision: entry.scopeRevision,
          items: [...entry.flows],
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
export type BudgetFlowSession = ReturnType<typeof createBudgetFlowSession>;
