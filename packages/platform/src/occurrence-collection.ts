import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  revokeOccurrenceRecords,
  optimisticOccurrenceRows,
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
  occurrenceWriteIntentSchema,
  occurrenceIntentCommand,
  resolutionIntentCommand,
  transactionIntentCommand,
  occurrenceSaveIntentCommand,
  occurrenceMoveIntentCommand,
  occurrenceBatchIntentCommand,
  historyDeletionIntentCommand,
  flowCategoryReplacementIntentCommand,
  flowAccountReplacementIntentCommand,
  matchesOccurrenceWrite,
  type BudgetOccurrences,
  type OccurrenceRecords,
  type OccurrenceWriteIntent,
  type OccurrenceWriteResult,
  type OccurrenceView,
  type SessionContext,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import type { OccurrenceMutationJournal } from "./occurrence-journal.js";
import { createFinancialCollection } from "./financial-collection.js";

/** The shared owner retains original recovery intent while the RPC receives only its public command. */
export function createOccurrenceCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<
    DataAdapter,
    | "readBudgetOccurrences"
    | "mutateOccurrence"
    | "mutateResolution"
    | "mutateTransaction"
    | "mutateOccurrenceSave"
    | "mutateOccurrenceMove"
    | "mutateOccurrenceBatch"
    | "mutateHistoryDeletion"
    | "mutateFlowCategoryReplacement"
    | "mutateFlowAccountReplacement"
  >;
  initial: unknown;
  journal: OccurrenceMutationJournal;
}) {
  return createFinancialCollection<
    Readonly<BudgetOccurrences>,
    OccurrenceRecords,
    OccurrenceWriteIntent,
    OccurrenceWriteResult,
    OccurrenceView
  >({
    kind: "occurrence",
    lifetime: input.lifetime,
    initial: input.initial,
    journal: input.journal,
    read: (budgetId, signal) =>
      input.data.readBudgetOccurrences(input.context, { budgetId }, { signal }),
    write: (intent, signal) =>
      intent.command === "flow.replaceAccount"
        ? input.data.mutateFlowAccountReplacement(
            input.context,
            flowAccountReplacementIntentCommand(intent),
            { signal },
          )
        : intent.command === "flow.replaceCategory"
          ? input.data.mutateFlowCategoryReplacement(
              input.context,
              flowCategoryReplacementIntentCommand(intent),
              { signal },
            )
          : intent.command === "history.delete"
            ? input.data.mutateHistoryDeletion(
                input.context,
                historyDeletionIntentCommand(intent),
                { signal },
              )
            : intent.command === "occurrence.batchUpdate"
              ? input.data.mutateOccurrenceBatch(
                  input.context,
                  occurrenceBatchIntentCommand(intent),
                  { signal },
                )
              : intent.command === "occurrence.move"
                ? input.data.mutateOccurrenceMove(
                    input.context,
                    occurrenceMoveIntentCommand(intent),
                    { signal },
                  )
                : intent.command === "occurrence.save"
                  ? input.data.mutateOccurrenceSave(
                      input.context,
                      occurrenceSaveIntentCommand(intent),
                      { signal },
                    )
                  : intent.command === "transaction.create" ||
                      intent.command === "transaction.update" ||
                      intent.command === "transaction.delete"
                    ? input.data.mutateTransaction(
                        input.context,
                        transactionIntentCommand(intent),
                        { signal },
                      )
                    : intent.command === "occurrence.update" ||
                        intent.command === "occurrence.reset"
                      ? input.data.mutateOccurrence(
                          input.context,
                          occurrenceIntentCommand(intent),
                          { signal },
                        )
                      : input.data.mutateResolution(
                          input.context,
                          resolutionIntentCommand(intent),
                          { signal },
                        ),
    domain: {
      command: occurrenceWriteIntentSchema,
      initial: initialOccurrenceRecords,
      read: applyOccurrenceRead,
      receipt: applyOccurrenceReceipt,
      revoke: revokeOccurrenceRecords,
      optimistic: optimisticOccurrenceRows,
      resource: occurrenceMutationResource,
      overlaps: occurrenceMutationsOverlap,
      matches: matchesOccurrenceWrite,
    },
  });
}
export type OccurrenceCollection = ReturnType<
  typeof createOccurrenceCollection
>;
