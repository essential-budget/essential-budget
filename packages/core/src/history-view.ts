import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { historyEntitySchema } from "./history.js";
import {
  historyTransactionsRequestSchema,
  type HistoryTransactions,
} from "./history-transactions.js";
import { DomainError, uuidSchema } from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

/** Detach and freeze the recorded labels and schedule, independently of live definitions. */
export function freezeHistoryEntity(input: unknown) {
  const history = historyEntitySchema.parse(input);
  Object.freeze(history.accountSnapshot);
  if (history.categorySnapshot.parent !== null)
    Object.freeze(history.categorySnapshot.parent);
  Object.freeze(history.categorySnapshot);
  if (history.transferSnapshot !== null)
    Object.freeze(history.transferSnapshot);
  const timing = history.scheduleSnapshot.timing;
  if (timing.kind === "weekly") Object.freeze(timing.weekdays);
  if (timing.kind === "monthly") Object.freeze(timing.monthDays);
  Object.freeze(timing);
  Object.freeze(history.scheduleSnapshot);
  Object.freeze(history.transactionIds);
  return Object.freeze(history);
}

/** Opening a historical item pins its real identity and the complete-read revision. */
export function historyViewBaseline(
  snapshotInput: unknown,
  historyIdInput: unknown,
) {
  const data = budgetOccurrencesSchema.parse(snapshotInput);
  const historyId = uuidSchema.parse(historyIdInput);
  const original = data.history.find((row) => row.id === historyId);
  if (original === undefined) throw new DomainError("missing_reference");
  const history = freezeHistoryEntity(original);
  return Object.freeze({
    history,
    request: Object.freeze(
      historyTransactionsRequestSchema.parse({
        budgetId: data.budgetId,
        historyId: history.id,
        expectedVersion: history.version,
        expectedScopeRevision: data.scopeRevision,
      }),
    ),
  });
}
export type HistoryViewBaseline = ReturnType<typeof historyViewBaseline>;

/** A validated complete archived read must still belong to the exact opening history. */
export function historyViewPayments(
  baseline: HistoryViewBaseline,
  archive: HistoryTransactions,
) {
  const { history, request } = baseline;
  const payments = z.array(transactionEntitySchema).parse(archive.items);
  const ids = new Set(payments.map((row) => row.id));
  if (
    archive.budgetId !== request.budgetId ||
    archive.scopeRevision !== request.expectedScopeRevision ||
    archive.history.id !== history.id ||
    archive.history.version !== history.version ||
    archive.history.flowId !== history.flowId ||
    archive.history.scheduleId !== history.scheduleId ||
    archive.history.position !== history.position ||
    archive.totalCount !== payments.length ||
    ids.size !== payments.length ||
    history.transactionIds.length !== payments.length ||
    !history.transactionIds.every((id) => ids.has(id)) ||
    !payments.every(
      (row) =>
        row.budgetId === history.budgetId &&
        row.historyId === history.id &&
        row.flowId === history.flowId &&
        row.scheduleId === history.scheduleId &&
        row.position === history.position,
    )
  )
    throw new DomainError("invalid_input");
  return Object.freeze(payments.map((row) => Object.freeze(row)));
}
