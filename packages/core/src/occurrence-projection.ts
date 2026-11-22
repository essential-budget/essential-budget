import { z } from "zod";
import { historyEntitySchema } from "./history.js";
import {
  calculateFlowEvents,
  calculateSelectedFlowEvents,
  selectedFlowCalculationSchema,
  flowCalculationSchema,
  occurrenceSchema,
} from "./occurrences.js";
import { DomainError, uuidSchema } from "./primitives.js";

export const occurrenceProjectionInputSchema = z.strictObject({
  budgetId: uuidSchema,
  current: flowCalculationSchema,
  history: z.array(historyEntitySchema),
});
export const selectedOccurrenceProjectionInputSchema = z.strictObject({
  budgetId: uuidSchema,
  current: selectedFlowCalculationSchema,
  history: z.array(historyEntitySchema),
});
export type SelectedOccurrenceProjectionInput = z.infer<
  typeof selectedOccurrenceProjectionInputSchema
>;
export const occurrenceProjectionSchema = z.strictObject({
  openOccurrences: z.array(
    occurrenceSchema.extend({ status: z.enum(["scheduled", "pending"]) }),
  ),
  history: z.array(historyEntitySchema),
});
export type OccurrenceProjectionInput = z.infer<
  typeof occurrenceProjectionInputSchema
>;
export type OccurrenceProjection = z.infer<typeof occurrenceProjectionSchema>;

const occurrenceKey = (scheduleId: string, position: number) =>
  `${scheduleId}:${position}`;
function assertUnique(values: readonly string[]): void {
  if (new Set(values).size !== values.length)
    throw new DomainError("duplicate_identity");
}

/**
 * Compose one authorized snapshot. Current bounds apply to generated due dates;
 * all supplied history is preserved, including records outside those bounds.
 * History is not an actionable occurrence or an additional balance projection.
 */
export function projectFlowOccurrences(
  input: OccurrenceProjectionInput,
): OccurrenceProjection {
  return projectValidatedOccurrences(
    occurrenceProjectionInputSchema.parse(input),
  );
}

/** Exact ordinal projection retains the same archived guards and financial rules. */
export function projectSelectedFlowOccurrences(
  input: SelectedOccurrenceProjectionInput,
): OccurrenceProjection {
  return projectValidatedOccurrences(
    selectedOccurrenceProjectionInputSchema.parse(input),
  );
}

function projectValidatedOccurrences({
  budgetId,
  current,
  history,
}:
  | OccurrenceProjectionInput
  | SelectedOccurrenceProjectionInput): OccurrenceProjection {
  assertUnique(history.map((entry) => entry.id));
  assertUnique(
    history.map((entry) => occurrenceKey(entry.scheduleId, entry.position)),
  );
  assertUnique(history.flatMap((entry) => entry.transactionIds));
  const schedules = current.flows.flatMap((flow) =>
    flow.schedules.map((schedule) => ({ flowId: flow.id, schedule })),
  );
  const bySchedule = new Map(
    schedules.map((entry) => [entry.schedule.id, entry]),
  );
  const closed = new Map<string, Set<number>>();
  function close(scheduleId: string, position: number): void {
    const positions = closed.get(scheduleId) ?? new Set<number>();
    positions.add(position);
    closed.set(scheduleId, positions);
  }
  for (const entry of history) {
    if (entry.budgetId !== budgetId) throw new DomainError("invalid_input");
    const live = bySchedule.get(entry.scheduleId);
    if (live) {
      if (live.flowId !== entry.scheduleSnapshot.flowId)
        throw new DomainError("missing_reference");
      const opposite =
        entry.status === "resolved"
          ? live.schedule.deletedPositions
          : live.schedule.resolvedPositions;
      if (opposite.includes(entry.position))
        throw new DomainError("invalid_input");
    }
    close(entry.scheduleId, entry.position);
  }
  for (const { schedule } of schedules)
    for (const position of [
      ...schedule.resolvedPositions,
      ...schedule.deletedPositions,
    ])
      close(schedule.id, position);
  for (const change of current.changes)
    if (change.status === "resolved" || change.status === "deleted")
      close(change.scheduleId, change.position);

  // A payment cannot belong to a different archived identity or remain open there.
  const archivedPayments = new Map(
    history.flatMap((entry) =>
      entry.transactionIds.map(
        (id) => [id, occurrenceKey(entry.scheduleId, entry.position)] as const,
      ),
    ),
  );
  for (const change of current.changes)
    for (const transaction of change.transactions) {
      const archived = archivedPayments.get(transaction.id);
      if (
        archived !== undefined &&
        archived !== occurrenceKey(change.scheduleId, change.position)
      )
        throw new DomainError("invalid_input");
    }

  // Local calculation copies exclude closed keys before any current date, label,
  // account lookup or amount is used. Persisted guards are never rewritten.
  const open = {
    ...current,
    flows: current.flows.map((flow) => ({
      ...flow,
      schedules: flow.schedules.map((schedule) => ({
        ...schedule,
        resolvedPositions: [],
        deletedPositions: [...(closed.get(schedule.id) ?? [])],
      })),
    })),
  };
  const openOccurrences =
    "positions" in open
      ? calculateSelectedFlowEvents(open)
      : calculateFlowEvents(open);
  return occurrenceProjectionSchema.parse({
    openOccurrences,
    history: history.toSorted(
      (a, b) =>
        a.payOnDate.localeCompare(b.payOnDate, "en") ||
        a.scheduleSnapshot.flowId.localeCompare(
          b.scheduleSnapshot.flowId,
          "en",
        ) ||
        a.scheduleId.localeCompare(b.scheduleId, "en") ||
        a.position - b.position,
    ),
  });
}
