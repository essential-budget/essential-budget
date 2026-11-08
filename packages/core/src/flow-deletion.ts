import { z } from "zod";
import { flowEntitySchema } from "./flows.js";
import { storedEntityNameSchema } from "./entity-fields.js";
import { countSchema, uuidSchema, versionSchema } from "./primitives.js";

export const flowDeletionRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  flowId: uuidSchema,
});
export const flowDeletionImpactSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: z.enum(["owner", "edit"]),
    scopeRevision: countSchema,
    flow: flowEntitySchema,
    affected: z.strictObject({
      schedules: countSchema,
      occurrenceChanges: countSchema,
      resolvedOccurrences: countSchema,
      deletedOccurrences: countSchema,
      history: countSchema,
      transactions: countSchema,
      linkedReceipts: countSchema,
      receiptPostings: countSchema,
      mappedProducts: countSchema,
      receiptSyncRules: countSchema,
    }),
    changedAttributes: z.strictObject({
      name: countSchema,
      description: countSchema,
      accountId: countSchema,
      categoryId: countSchema,
      transferToAccountId: countSchema,
      amount: countSchema,
      sortOrder: countSchema,
      status: countSchema,
      payOnDate: countSchema,
      paidDate: countSchema,
    }),
    replacements: z.array(
      z.strictObject({
        id: uuidSchema,
        budgetId: uuidSchema,
        name: storedEntityNameSchema,
        categoryId: uuidSchema,
        version: versionSchema,
      }),
    ),
  })
  .refine((value) => value.flow.budgetId === value.budgetId)
  .refine((value) =>
    value.replacements.every(
      (flow) => flow.budgetId === value.budgetId && flow.id !== value.flow.id,
    ),
  )
  .refine(
    (value) =>
      new Set(value.replacements.map((flow) => flow.id)).size ===
      value.replacements.length,
  )
  .refine((value) => value.affected.schedules === value.flow.schedules.length)
  .refine(
    (value) =>
      value.affected.resolvedOccurrences ===
      value.flow.schedules.reduce(
        (total, schedule) => total + schedule.resolvedPositions.length,
        0,
      ),
  )
  .refine(
    (value) =>
      value.affected.deletedOccurrences ===
      value.flow.schedules.reduce(
        (total, schedule) => total + schedule.deletedPositions.length,
        0,
      ),
  )
  .refine((value) =>
    Object.values(value.changedAttributes).every(
      (count) => count <= value.affected.occurrenceChanges,
    ),
  );
export type FlowDeletionImpact = z.infer<typeof flowDeletionImpactSchema>;

/** Current impact describes references; every destructive command rechecks authority. */
export function matchesFlowDeletionImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = flowDeletionRequestSchema.safeParse(request);
  const actual = flowDeletionImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.flowId === actual.data.flow.id
  );
}
