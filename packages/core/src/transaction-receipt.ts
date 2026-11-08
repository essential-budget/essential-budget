import {
  transactionCommandSchema,
  transactionMutationResultSchema,
  type TransactionCommand,
  type TransactionEntity,
} from "./transactions.js";

/** Correlate a manual payment reply without reconstructing authoritative account balances. */
export function matchesTransactionReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = transactionCommandSchema.safeParse(commandInput);
  const result = transactionMutationResultSchema.safeParse(resultInput);
  if (!command.success || !result.success) return false;
  const requested = command.data;
  const saved = result.data;
  const flow = saved.entities.find((entry) => entry.kind === "flow")!.entity;
  const schedule = flow.schedules.find(
    (entry) => entry.id === requested.scheduleId,
  );
  if (
    requested.requestId !== saved.requestId ||
    requested.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
    flow.id !== requested.flowId ||
    flow.budgetId !== requested.budgetId ||
    flow.version !== requested.expectedFlowVersion + 1 ||
    schedule === undefined ||
    schedule.resolvedPositions.includes(requested.position) ||
    schedule.deletedPositions.includes(requested.position) ||
    (requested.command !== "transaction.create" &&
      requested.expectedVersion === Number.MAX_SAFE_INTEGER)
  )
    return false;
  if (requested.command === "transaction.delete") {
    const removed = saved.deleted[0];
    return (
      removed !== undefined &&
      removed.id === requested.transactionId &&
      removed.version === requested.expectedVersion + 1
    );
  }
  const payment = saved.entities.find(
    (entry) => entry.kind === "transaction",
  )?.entity;
  if (!matchesTransactionPayment(requested, payment)) return false;
  const accounts = saved.entities.filter((entry) => entry.kind === "account");
  return requested.command === "transaction.create"
    ? requested.input.amount === 0
      ? accounts.length === 0
      : accounts.length > 0
    : requested.patch.amount !== undefined || accounts.length === 0;
}

/** Match a parsed actual payment independently of combined account effects. */
export function matchesTransactionPayment(
  requested: Exclude<TransactionCommand, { command: "transaction.delete" }>,
  payment: TransactionEntity | undefined,
): boolean {
  if (
    payment === undefined ||
    payment.scheduleId !== requested.scheduleId ||
    payment.position !== requested.position ||
    payment.source !== "manual" ||
    payment.sourceIdentity !== null ||
    payment.receiptId !== null ||
    payment.historyId !== null ||
    payment.balanceState !== "applied"
  )
    return false;
  if (requested.command === "transaction.create") {
    return (
      payment.version === 1 &&
      payment.createdAt === payment.updatedAt &&
      payment.date === requested.input.date &&
      payment.amount === requested.input.amount &&
      payment.description === requested.input.description
    );
  }
  return (
    payment.id === requested.transactionId &&
    payment.version === requested.expectedVersion + 1 &&
    (requested.patch.date === undefined ||
      payment.date === requested.patch.date) &&
    (requested.patch.amount === undefined ||
      payment.amount === requested.patch.amount) &&
    (requested.patch.description === undefined ||
      payment.description === requested.patch.description)
  );
}
