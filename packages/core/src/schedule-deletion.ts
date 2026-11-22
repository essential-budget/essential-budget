import { z } from "zod";
import { flowEntitySchema } from "./flows.js";
import { countSchema, uuidSchema } from "./primitives.js";

export const scheduleDependencyCountsSchema = z.strictObject({
  occurrenceChanges: countSchema,
  resolvedOccurrences: countSchema,
  deletedOccurrences: countSchema,
  history: countSchema,
  transactions: countSchema,
  linkedReceipts: countSchema,
  receiptPostings: countSchema,
});

export const scheduleDeletionRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
});

export const scheduleDeletionImpactSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: z.enum(["owner", "edit"]),
    scopeRevision: countSchema,
    flow: flowEntitySchema,
    scheduleId: uuidSchema,
    affected: scheduleDependencyCountsSchema,
  })
  .refine((value) => value.flow.budgetId === value.budgetId)
  .refine((value) => {
    const schedule = value.flow.schedules.find(
      (row) => row.id === value.scheduleId,
    );
    return (
      schedule !== undefined &&
      value.affected.resolvedOccurrences ===
        schedule.resolvedPositions.length &&
      value.affected.deletedOccurrences === schedule.deletedPositions.length
    );
  });

export type ScheduleDeletionImpact = z.infer<
  typeof scheduleDeletionImpactSchema
>;

/** Reviewed impact is scoped data, never a substitute for mutation authorization. */
export function matchesScheduleDeletionImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = scheduleDeletionRequestSchema.safeParse(request);
  const actual = scheduleDeletionImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.flowId === actual.data.flow.id &&
    expected.data.scheduleId === actual.data.scheduleId
  );
}
