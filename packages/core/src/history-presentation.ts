import { defaultHistoryCategoryColor } from "./category-color.js";
import { instantToDateOnly, timeZoneSchema } from "./dates.js";
import type { HistoryEntity } from "./history.js";
import {
  freezeHistoryEntity,
  historyViewPayments,
  type HistoryViewBaseline,
} from "./history-view.js";
import type { HistoryTransactions } from "./history-transactions.js";
import { sumMinorUnits } from "./primitives.js";
import { transactionProgress } from "./transaction-progress.js";

/** The grid keeps actual identities and signed values while using only recorded labels. */
export function historyGridRows(
  input: readonly HistoryEntity[],
  timeZoneInput: string,
  dark: boolean,
) {
  const timeZone = timeZoneSchema.parse(timeZoneInput);
  return input.map((row) => {
    const history = freezeHistoryEntity(row);
    return Object.freeze({
      ...history,
      accountName: history.accountSnapshot.name,
      categoryName: history.categorySnapshot.name,
      iconName: history.categorySnapshot.iconName,
      color: defaultHistoryCategoryColor(history.categorySnapshot, dark),
      actionDate: instantToDateOnly(history.createdAt, timeZone),
    });
  });
}
export type HistoryGridRow = ReturnType<typeof historyGridRows>[number];

/** Recorded payments remain inspectable even when their sources prohibit undo. */
export function historyPaymentPresentation(
  baseline: HistoryViewBaseline,
  archive: HistoryTransactions,
) {
  const history = baseline.history;
  const payments = historyViewPayments(baseline, archive);
  const actualAmount = sumMinorUnits(payments.map((row) => row.amount));
  const plannedAmount =
    history.budgetedAmount ?? history.scheduleSnapshot.amount;
  return Object.freeze({
    payments,
    actualAmount,
    plannedAmount,
    recordedAmount: history.amount,
    splitAmount:
      payments.length > 0 && history.categorySnapshot.type !== "transfer",
    difference: actualAmount - Math.abs(plannedAmount),
    progress: Object.freeze(
      transactionProgress(
        actualAmount,
        plannedAmount,
        history.categorySnapshot.type,
      ),
    ),
  });
}
