import { z } from "zod";
import {
  transactionFormBaseline,
  transactionFormEditable,
  initialTransactionForm,
} from "./transaction-form.js";
import { resolutionMutationIntent } from "./resolution-intent.js";

const actionSchema = z.enum(["resolve", "skip"]);

/** The confirmation and its destination share one complete original selection. */
export function occurrenceResolutionContext(
  snapshotInput: unknown,
  targetInput: unknown,
) {
  const baseline = transactionFormBaseline(snapshotInput, targetInput);
  const { occurrence, transactions, category } = baseline;
  return Object.freeze({
    baseline,
    name: occurrence.change?.name ?? occurrence.flow.name,
    // Financial eligibility only; the owner checks current authority at dispatch.
    originalsEditable:
      occurrence.flow.version < Number.MAX_SAFE_INTEGER &&
      transactions.every(transactionFormEditable),
    confirmEmpty:
      occurrence.flow.spansPeriod &&
      transactions.length === 0 &&
      category.type !== "transfer",
    keepsPaymentBalance: transactions.length > 0,
  });
}

/** Only public command fields and actual original payments enter the shared resolution owner. */
export function occurrenceResolutionIntent(
  requestInput: unknown,
  actionInput: unknown,
  snapshotInput: unknown,
  targetInput: unknown,
) {
  const action = actionSchema.parse(actionInput);
  const { baseline } = occurrenceResolutionContext(snapshotInput, targetInput);
  const { occurrence, transactions } = baseline;
  const target = {
    requestId: requestInput,
    budgetId: occurrence.budgetId,
    flowId: occurrence.flowId,
    scheduleId: occurrence.scheduleId,
    position: occurrence.position,
    expectedFlowVersion: occurrence.flow.version,
  };
  return resolutionMutationIntent(
    action === "resolve"
      ? {
          command: "occurrence.resolve",
          ...target,
          paidDate: occurrence.change?.paidDate ?? null,
        }
      : { command: "occurrence.skip", ...target },
    { history: null, transactions },
  );
}

/** Opening from the resolve prompt prepares work without staging or committing it. */
export function occurrenceTransactionPrefill(
  snapshotInput: unknown,
  targetInput: unknown,
  currency: string,
  locale: string,
) {
  const { baseline } = occurrenceResolutionContext(snapshotInput, targetInput);
  if (baseline.category.type === "transfer") return null;
  const { occurrence } = baseline;
  return initialTransactionForm(
    {
      date: occurrence.change?.payOnDate ?? occurrence.dueDate,
      amount: occurrence.change?.amount ?? occurrence.schedule.amount,
      description: null,
    },
    currency,
    locale,
  );
}
