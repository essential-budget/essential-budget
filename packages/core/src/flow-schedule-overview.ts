import { z } from "zod";
import { flowEntitySchema } from "./flows.js";
import { budgetPermissionSchema } from "./budgets.js";
import { countSchema, uuidSchema } from "./primitives.js";

export const flowScheduleOverviewRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  flowId: uuidSchema,
});

/** Informational counts accompany the same current aggregate for every budget reader. */
export const flowScheduleOverviewSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: budgetPermissionSchema,
    scopeRevision: countSchema,
    flow: flowEntitySchema,
    customizationCounts: z.array(
      z.strictObject({ scheduleId: uuidSchema, count: countSchema }),
    ),
  })
  .refine((value) => value.flow.budgetId === value.budgetId)
  .refine(
    (value) => value.customizationCounts.length === value.flow.schedules.length,
  )
  .refine(
    (value) =>
      new Set(value.customizationCounts.map((entry) => entry.scheduleId))
        .size === value.customizationCounts.length,
  )
  .refine((value) =>
    value.customizationCounts.every((entry) =>
      value.flow.schedules.some((schedule) => schedule.id === entry.scheduleId),
    ),
  );

export type FlowScheduleOverview = z.infer<typeof flowScheduleOverviewSchema>;

/** Current read correlation does not grant authority to edit or accept a timing proposal. */
export function matchesFlowScheduleOverview(
  request: unknown,
  result: unknown,
): boolean {
  const expected = flowScheduleOverviewRequestSchema.safeParse(request);
  const actual = flowScheduleOverviewSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.flowId === actual.data.flow.id
  );
}
