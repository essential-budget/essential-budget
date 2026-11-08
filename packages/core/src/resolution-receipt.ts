import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
} from "./resolutions.js";

/** Bind an archival transition to its exact command and stable occurrence. */
export function matchesResolutionReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = resolutionCommandSchema.safeParse(commandInput);
  const result = resolutionMutationResultSchema.safeParse(resultInput);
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
    saved.entities.some(
      (entry) =>
        entry.kind === "transaction" &&
        (entry.entity.scheduleId !== requested.scheduleId ||
          entry.entity.position !== requested.position),
    )
  )
    return false;
  if (requested.command === "occurrence.unresolve") {
    const removed = saved.deleted[0];
    return (
      requested.expectedVersion < Number.MAX_SAFE_INTEGER &&
      removed !== undefined &&
      removed.id === requested.historyId &&
      removed.version === requested.expectedVersion + 1 &&
      !schedule.resolvedPositions.includes(requested.position) &&
      !schedule.deletedPositions.includes(requested.position) &&
      (!saved.entities.some((entry) => entry.kind === "account") ||
        (requested.reverseBalance &&
          !saved.entities.some((entry) => entry.kind === "transaction")))
    );
  }
  const history = saved.entities.find(
    (entry) => entry.kind === "history",
  )?.entity;
  if (
    history === undefined ||
    history.scheduleId !== requested.scheduleId ||
    history.position !== requested.position ||
    history.version !== 1 ||
    history.accountId !== history.accountSnapshot.id ||
    history.transferToAccountId !== (history.transferSnapshot?.id ?? null) ||
    history.status !==
      (requested.command === "occurrence.resolve" ? "resolved" : "deleted") ||
    history.paidDate !==
      (requested.command === "occurrence.resolve" ? requested.paidDate : null)
  )
    return false;
  const accounts = saved.entities.filter((entry) => entry.kind === "account");
  if (
    requested.command === "occurrence.skip" ||
    history.transactionIds.length > 0 ||
    history.amount === 0
  )
    return accounts.length === 0;
  return (
    accounts.length === (history.transferToAccountId === null ? 1 : 2) &&
    accounts.every(
      ({ entity }) =>
        entity.id === history.accountId ||
        entity.id === history.transferToAccountId,
    )
  );
}
