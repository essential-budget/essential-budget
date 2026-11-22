import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
} from "./occurrence-save.js";
import { occurrenceOverrideFields } from "./occurrence-receipt.js";
import { matchesTransactionPayment } from "./transaction-receipt.js";

/** Match declared work without predicting balances or replacing original recovery context. */
export function matchesOccurrenceSaveReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = occurrenceSaveCommandSchema.safeParse(commandInput);
  const result = occurrenceSaveResultSchema.safeParse(resultInput);
  if (!command.success || !result.success) return false;
  const requested = command.data;
  const saved = result.data;
  const flow = saved.entities.find((entry) => entry.kind === "flow")!.entity;
  const schedule = flow.schedules.find(
    (row) => row.id === requested.scheduleId,
  );
  if (
    requested.requestId !== saved.requestId ||
    requested.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
    flow.id !== requested.flowId ||
    flow.budgetId !== requested.budgetId ||
    flow.version !== requested.expectedFlowVersion + 1 ||
    schedule === undefined ||
    schedule.resolvedPositions.includes(requested.position) ||
    schedule.deletedPositions.includes(requested.position)
  )
    return false;
  const payments = saved.entities.filter(
    (entry) => entry.kind === "transaction",
  );
  const removed = saved.deleted.filter((entry) => entry.kind === "transaction");
  const creates = requested.transactions.filter(
    (item) => item.operation === "create",
  );
  const deletes = requested.transactions.filter(
    (item) => item.operation === "delete",
  );
  if (
    payments.length !== requested.transactions.length - deletes.length ||
    removed.length !== deletes.length ||
    saved.created.length !== creates.length ||
    !saved.created.every((mapping) =>
      creates.some((item) => item.operationId === mapping.operationId),
    )
  )
    return false;
  const target = {
    requestId: requested.requestId,
    budgetId: requested.budgetId,
    flowId: requested.flowId,
    scheduleId: requested.scheduleId,
    position: requested.position,
    expectedFlowVersion: requested.expectedFlowVersion,
  };
  for (const operation of requested.transactions) {
    if (
      operation.operation !== "create" &&
      operation.expectedVersion === Number.MAX_SAFE_INTEGER
    )
      return false;
    if (operation.operation === "delete") {
      if (
        !removed.some(
          (entry) =>
            entry.id === operation.transactionId &&
            entry.version === operation.expectedVersion + 1,
        )
      )
        return false;
      continue;
    }
    if (operation.operation === "create") {
      // Strict schemas and exact map membership above guarantee this mapping exists.
      const mapping = saved.created.find(
        (entry) => entry.operationId === operation.operationId,
      )!;
      if (
        requested.transactions.some(
          (entry) =>
            entry.operation !== "create" &&
            entry.transactionId === mapping.transactionId,
        )
      )
        return false;
      const payment = payments.find(
        (entry) => entry.entity.id === mapping.transactionId,
      )!.entity;
      if (
        !matchesTransactionPayment(
          { ...target, command: "transaction.create", input: operation.input },
          payment,
        )
      )
        return false;
    } else {
      const payment = payments.find(
        (entry) => entry.entity.id === operation.transactionId,
      )?.entity;
      if (
        !matchesTransactionPayment(
          {
            ...target,
            command: "transaction.update",
            transactionId: operation.transactionId,
            expectedVersion: operation.expectedVersion,
            patch: operation.patch,
          },
          payment,
        )
      )
        return false;
    }
  }
  const change = saved.entities.find(
    (entry) => entry.kind === "occurrence-change",
  )?.entity;
  const changeDeletion = saved.deleted.find(
    (entry) => entry.kind === "occurrence-change",
  );
  if (requested.change === null)
    return change === undefined && changeDeletion === undefined;
  if (requested.change.expectedVersion === Number.MAX_SAFE_INTEGER)
    return false;
  if (requested.change.operation === "reset") {
    return (
      changeDeletion !== undefined &&
      changeDeletion.version === requested.change.expectedVersion + 1
    );
  }
  if (
    change === undefined ||
    change.scheduleId !== requested.scheduleId ||
    change.position !== requested.position ||
    change.version !== (requested.change.expectedVersion ?? 0) + 1
  )
    return false;
  const patch = requested.change.patch;
  return occurrenceOverrideFields.every((field) => {
    const action = patch[field];
    if (action === undefined) return true;
    return action.operation === "set"
      ? change[field] === action.value
      : !Object.hasOwn(change, field);
  });
}
