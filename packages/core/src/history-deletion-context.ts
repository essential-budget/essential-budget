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
