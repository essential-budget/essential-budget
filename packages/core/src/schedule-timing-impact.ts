import { z } from "zod";
import { flowEntitySchema, scheduleEntityToProjection } from "./flows.js";
import { countSchema, uuidSchema } from "./primitives.js";
import { scheduleDependencyCountsSchema } from "./schedule-deletion.js";
import {
  classifyScheduleTimingChange,
  isPositionAffected,
  scheduleTimingChangeSchema,
  scheduleTimingSchema,
} from "./schedules.js";

export const scheduleTimingRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  timing: scheduleTimingSchema,
});

export const scheduleTimingImpactSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: z.enum(["owner", "edit"]),
    scopeRevision: countSchema,
    flow: flowEntitySchema,
    scheduleId: uuidSchema,
    timing: scheduleTimingSchema,
    change: scheduleTimingChangeSchema,
    affected: scheduleDependencyCountsSchema,
  })
  .refine((value) => value.flow.budgetId === value.budgetId)
  .refine((value) => {
    const schedule = value.flow.schedules.find(
      (row) => row.id === value.scheduleId,
    );
    if (schedule === undefined) return false;
    try {
      const expected = classifyScheduleTimingChange(
        scheduleEntityToProjection(schedule).timing,
        value.timing,
      );
      if (
        JSON.stringify(scheduleTimingChangeSchema.parse(expected)) !==
        JSON.stringify(value.change)
      )
        return false;
    } catch {
      return false;
    }
    const affected = (position: number) =>
      isPositionAffected(value.change, position);
    return (
      value.affected.resolvedOccurrences ===
        schedule.resolvedPositions.filter(affected).length &&
      value.affected.deletedOccurrences ===
        schedule.deletedPositions.filter(affected).length &&
      (value.change.kind !== "unchanged" ||
        Object.values(value.affected).every((count) => count === 0))
    );
  });

export type ScheduleTimingImpact = z.infer<typeof scheduleTimingImpactSchema>;

/** Correlate a review to its exact proposal; writes still require current authority. */
export function matchesScheduleTimingImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = scheduleTimingRequestSchema.safeParse(request);
  const actual = scheduleTimingImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.flowId === actual.data.flow.id &&
    expected.data.scheduleId === actual.data.scheduleId &&
    JSON.stringify(expected.data.timing) === JSON.stringify(actual.data.timing)
  );
}
