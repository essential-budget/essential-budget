import { z } from "zod";
import {
  budgetOccurrencesSchema,
  type BudgetOccurrences,
} from "./budget-occurrences.js";
import { freezeFlowEntity } from "./flow-state.js";
import { scheduleEntityToProjection } from "./flows.js";
import { historyViewBaseline, historyViewPayments } from "./history-view.js";
import type { HistoryTransactions } from "./history-transactions.js";
import type { HistoryEntity } from "./history.js";
import { DomainError } from "./primitives.js";
import { resolutionMutationIntent } from "./resolution-intent.js";
import {
  classifyScheduleTimingChange,
  isPositionAffected,
} from "./schedules.js";
import type { TransactionEntity } from "./transactions.js";

/** Financial readiness only; current authority and hidden dependencies remain server enforced. */
function undoBlocker(
  data: BudgetOccurrences,
  history: HistoryEntity,
  payments: readonly TransactionEntity[],
) {
  const flow = data.flows.find((row) => row.id === history.flowId);
  const schedule = flow?.schedules.find((row) => row.id === history.scheduleId);
  if (!flow || !schedule) return "missing-parent" as const;
  if (
    [
      history.version,
      flow.version,
      schedule.version,
      ...payments.map((row) => row.version),
    ].includes(Number.MAX_SAFE_INTEGER)
  )
    return "version-limit" as const;
  const positions =
    history.status === "resolved"
      ? schedule.resolvedPositions
      : schedule.deletedPositions;
  if (!positions.includes(history.position)) return "missing-marker" as const;
  const timing = classifyScheduleTimingChange(
    history.scheduleSnapshot.timing,
    scheduleEntityToProjection(schedule).timing,
  );
  if (isPositionAffected(timing, history.position))
    return "changed-schedule" as const;
  const change = data.changes.find(
    (row) =>
      row.scheduleId === history.scheduleId &&
      row.position === history.position,
  );
  const accountId = change?.accountId ?? flow.accountId;
  const categoryId = change?.categoryId ?? flow.categoryId;
  const transferToAccountId =
    change?.transferToAccountId === undefined
      ? flow.transferToAccountId
      : change.transferToAccountId;
  const category = data.categories.find((row) => row.id === categoryId);
  if (
    accountId !== history.accountId ||
    categoryId !== history.categoryId ||
    transferToAccountId !== history.transferToAccountId ||
    !data.accounts.some((row) => row.id === accountId) ||
    (transferToAccountId !== null &&
      !data.accounts.some((row) => row.id === transferToAccountId)) ||
    category?.type !== history.categorySnapshot.type
  )
    return "changed-references" as const;
  if (
    payments.some(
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

/** Pin one original complete read and its exact complete archived payments for explicit undo. */
export function historyUndoContext(
  snapshotInput: unknown,
  historyIdInput: unknown,
  archive: HistoryTransactions,
) {
  const data = budgetOccurrencesSchema.parse(snapshotInput);
  const baseline = historyViewBaseline(data, historyIdInput);
  const transactions = historyViewPayments(baseline, archive);
  const flow = data.flows.find((row) => row.id === baseline.history.flowId);
  return Object.freeze({
    baseline,
    transactions,
    flow: flow === undefined ? null : freezeFlowEntity(flow),
    blocker: undoBlocker(data, baseline.history, transactions),
    allowsBalanceReversal:
      baseline.history.status === "resolved" && transactions.length === 0,
  });
}
export type HistoryUndoContext = ReturnType<typeof historyUndoContext>;

/** Carry the exact original history, parent version and payment identities into the shared owner. */
export function historyUndoIntent(
  requestInput: unknown,
  context: HistoryUndoContext,
  reverseBalanceInput: unknown,
) {
  const reverseBalance = z.boolean().parse(reverseBalanceInput);
  if (context.flow === null || context.blocker !== null)
    throw new DomainError("invalid_input");
  const history = context.baseline.history;
  return resolutionMutationIntent(
    {
      command: "occurrence.unresolve",
      requestId: requestInput,
      budgetId: history.budgetId,
      flowId: history.flowId,
      scheduleId: history.scheduleId,
      position: history.position,
      expectedFlowVersion: context.flow.version,
      historyId: history.id,
      expectedVersion: history.version,
      reverseBalance: context.allowsBalanceReversal && reverseBalance,
    },
    { history, transactions: context.transactions },
  );
}
