import { historyDeletionIntentSchema } from "./history-deletion.js";
import { historyViewBaseline, historyViewPayments } from "./history-view.js";
import type { HistoryTransactions } from "./history-transactions.js";

/** Pin the exact reviewed archive independently of current labels and live parents. */
export function historyDeletionContext(
  snapshotInput: unknown,
  historyIdInput: unknown,
  archive: HistoryTransactions,
) {
  const baseline = historyViewBaseline(snapshotInput, historyIdInput);
  const transactions = historyViewPayments(baseline, archive);
  return Object.freeze({ baseline, transactions });
}
export type HistoryDeletionContext = ReturnType<typeof historyDeletionContext>;

/** No refreshed snapshot may silently replace the original confirmed record. */
export function historyDeletionIntent(
  requestInput: unknown,
  context: HistoryDeletionContext,
) {
  return historyDeletionIntentSchema.parse({
    command: "history.delete",
    requestId: requestInput,
    ...context.baseline.request,
    baseline: {
      history: context.baseline.history,
      transactions: context.transactions,
    },
  });
}

/** Explain known refusal without requiring live parents or granting mutation authority. */
export function historyDeletionBlocker(context: HistoryDeletionContext) {
  if (
    [
      context.baseline.history.version,
      context.baseline.request.expectedScopeRevision,
      ...context.transactions.map((row) => row.version),
    ].includes(Number.MAX_SAFE_INTEGER)
  )
    return "version-limit" as const;
  if (
    context.transactions.some(
      (row) =>
        row.source !== "manual" ||
        row.sourceIdentity !== null ||
        row.receiptId !== null ||
        row.balanceState !== "applied",
    )
  )
    return "protected-payment" as const;
  return null;
}
