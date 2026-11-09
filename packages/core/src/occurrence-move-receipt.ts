import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "./occurrence-move.js";

/** Accept only the complete committed date/rank batch for this original request. */
export function matchesOccurrenceMoveReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = occurrenceMoveCommandSchema.safeParse(commandInput);
  const result = occurrenceMoveResultSchema.safeParse(resultInput);
  if (!command.success || !result.success) return false;
  const requested = command.data;
  const saved = result.data;
  const flows = saved.entities.filter((row) => row.kind === "flow");
  const changes = saved.entities.filter(
    (row) => row.kind === "occurrence-change",
  );
  if (
    saved.requestId !== requested.requestId ||
    requested.expectedScopeRevision === Number.MAX_SAFE_INTEGER ||
    saved.scopeRevision !== requested.expectedScopeRevision + 1 ||
    flows.length !== new Set(requested.moves.map((row) => row.flowId)).size ||
    changes.length !== requested.moves.length
  )
    return false;
  for (const move of requested.moves) {
    const flow = flows.find((row) => row.entity.id === move.flowId)?.entity;
    if (
      move.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
      move.expectedVersion === Number.MAX_SAFE_INTEGER ||
      flow === undefined ||
      flow.budgetId !== requested.budgetId ||
      flow.version !== move.expectedFlowVersion + 1
    )
      return false;
    const schedule = flow.schedules.find((row) => row.id === move.scheduleId);
    if (
      schedule === undefined ||
      schedule.resolvedPositions.includes(move.position) ||
      schedule.deletedPositions.includes(move.position)
    )
      return false;
    const change = changes.find(
      ({ entity }) =>
        entity.flowId === move.flowId &&
        entity.scheduleId === move.scheduleId &&
        entity.position === move.position,
    )?.entity;
    if (
      change === undefined ||
      change.version !== (move.expectedVersion ?? 0) + 1 ||
      change.payOnDate !== move.payOnDate ||
      change.sortOrder !== move.sortOrder
    )
      return false;
  }
  return true;
}
