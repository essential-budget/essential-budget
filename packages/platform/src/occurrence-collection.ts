import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  revokeOccurrenceRecords,
  optimisticOccurrenceRows,
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
  occurrenceMutationIntentSchema,
  occurrenceIntentCommand,
  matchesOccurrenceIntent,
  type BudgetOccurrences,
  type OccurrenceRecords,
  type OccurrenceMutationIntent,
  type OccurrenceMutationResult,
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
  data: Pick<DataAdapter, "readBudgetOccurrences" | "mutateOccurrence">;
  initial: unknown;
  journal: OccurrenceMutationJournal;
}) {
  return createFinancialCollection<
    Readonly<BudgetOccurrences>,
    OccurrenceRecords,
    OccurrenceMutationIntent,
    OccurrenceMutationResult,
    OccurrenceView
  >({
    kind: "occurrence",
    lifetime: input.lifetime,
    initial: input.initial,
    journal: input.journal,
    read: (budgetId, signal) =>
      input.data.readBudgetOccurrences(input.context, { budgetId }, { signal }),
    write: (intent, signal) =>
      input.data.mutateOccurrence(
        input.context,
        occurrenceIntentCommand(intent),
        { signal },
      ),
    domain: {
      command: occurrenceMutationIntentSchema,
      initial: initialOccurrenceRecords,
      read: applyOccurrenceRead,
      receipt: applyOccurrenceReceipt,
      revoke: revokeOccurrenceRecords,
      optimistic: optimisticOccurrenceRows,
      resource: occurrenceMutationResource,
      overlaps: occurrenceMutationsOverlap,
      matches: matchesOccurrenceIntent,
    },
  });
}
export type OccurrenceCollection = ReturnType<
  typeof createOccurrenceCollection
>;
