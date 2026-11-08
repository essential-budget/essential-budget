import {
  flowCommandSchema,
  flowMutationResultSchema,
  scheduleEntityToProjection,
  type ScheduleEntity,
} from "./flows.js";
import { scheduleTimingSchema, type ScheduleTiming } from "./schedules.js";

function matchesSchedule(
  expected: { id?: string; amount: number; timing: ScheduleTiming },
  saved: ScheduleEntity,
): boolean {
  const projection = scheduleEntityToProjection(saved);
  return (
    (expected.id === undefined
      ? saved.version === 1 &&
        saved.resolvedPositions.length === 0 &&
        saved.deletedPositions.length === 0
      : saved.id === expected.id) &&
    expected.amount === saved.amount &&
    JSON.stringify(scheduleTimingSchema.parse(expected.timing)) ===
      JSON.stringify(scheduleTimingSchema.parse(projection.timing))
  );
}

/** Bind a committed aggregate to the exact normalized fields and schedule identities. */
export function matchesFlowReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = flowCommandSchema.safeParse(commandInput);
  const result = flowMutationResultSchema.safeParse(resultInput);
  if (
    !command.success ||
    !result.success ||
    command.data.requestId !== result.data.requestId
  )
    return false;
  const requested = command.data;
  if (requested.command === "flow.delete") {
    const removed = result.data.deleted[0];
    return (
      removed !== undefined &&
      requested.expectedVersion < Number.MAX_SAFE_INTEGER &&
      requested.expectedScopeRevision < Number.MAX_SAFE_INTEGER &&
      removed.budgetId === requested.budgetId &&
      removed.id === requested.flowId &&
      removed.version === requested.expectedVersion + 1 &&
      result.data.scopeRevision === requested.expectedScopeRevision + 1
    );
  }
  if (result.data.deleted.length !== 0) return false;
  if (requested.command === "flow.reorder") {
    return (
      result.data.entities.length === requested.order.length &&
      result.data.entities.every(({ entity }, index) => {
        const expected = requested.order[index]!;
        return (
          entity.budgetId === requested.budgetId &&
          expected.expectedVersion < Number.MAX_SAFE_INTEGER &&
          entity.id === expected.flowId &&
          entity.version === expected.expectedVersion + 1 &&
          entity.sortOrder === String(index + 1)
        );
      })
    );
  }
  if (result.data.entities.length !== 1) return false;
  const entity = result.data.entities[0]!.entity;
  if (entity.budgetId !== requested.budgetId) return false;
  if (requested.command === "flow.create") {
    if (entity.version !== 1) return false;
  } else if (
    requested.expectedVersion === Number.MAX_SAFE_INTEGER ||
    entity.id !== requested.flowId ||
    entity.version !== requested.expectedVersion + 1
  )
    return false;
  if (
    requested.command === "flow.update" &&
    requested.scheduleRemovals !== undefined &&
    (requested.scheduleRemovals.expectedScopeRevision ===
      Number.MAX_SAFE_INTEGER ||
      result.data.scopeRevision !==
        requested.scheduleRemovals.expectedScopeRevision + 1)
  )
    return false;
  if (requested.command === "flow.update") {
    for (const review of [
      requested.scheduleTimings,
      requested.scheduleAmounts,
    ]) {
      if (
        review !== undefined &&
        (review.expectedScopeRevision === Number.MAX_SAFE_INTEGER ||
          result.data.scopeRevision !== review.expectedScopeRevision + 1 ||
          !review.schedules.every(
            (entry) =>
              entry.expectedVersion < Number.MAX_SAFE_INTEGER &&
              entity.schedules.find(
                (schedule) => schedule.id === entry.scheduleId,
              )?.version ===
                entry.expectedVersion + 1,
          ))
      )
        return false;
    }
  }
  const fields =
    requested.command === "flow.create" ? requested.input : requested.patch;
  const { schedules, ...metadata } = fields;
  if (
    !Object.entries(metadata).every(
      ([key, value]) =>
        value === undefined || entity[key as keyof typeof metadata] === value,
    )
  )
    return false;
  if (schedules === undefined) return true;
  if (schedules.length !== entity.schedules.length) return false;
  const remaining = new Map(
    entity.schedules.map((schedule) => [schedule.id, schedule]),
  );
  // Consume retained identities before anonymous additions, including identical schedules.
  const identified = schedules.filter(
    (schedule) => "id" in schedule && schedule.id !== undefined,
  );
  const added = schedules.filter(
    (schedule) => !("id" in schedule) || schedule.id === undefined,
  );
  for (const expected of [...identified, ...added]) {
    const saved = [...remaining.values()].find((candidate) =>
      matchesSchedule(expected, candidate),
    );
    if (!saved) return false;
    remaining.delete(saved.id);
  }
  return true;
}
