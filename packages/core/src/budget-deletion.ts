import { z } from "zod";
import { storedEntityNameSchema } from "./entity-fields.js";
import { countSchema, uuidSchema, versionSchema } from "./primitives.js";

export const budgetDeletionRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});

/** A current review snapshot, never authorization for a later destructive write. */
export const budgetDeletionImpactSchema = z.strictObject({
  budgetId: uuidSchema,
  permission: z.literal("owner"),
  name: storedEntityNameSchema,
  version: versionSchema,
  scopeRevision: countSchema,
  ownerCount: versionSchema,
  resourceToken: z.string().regex(/^[a-f0-9]{64}$/),
  blockers: z.strictObject({
    unclassifiedData: z.boolean(),
    unsupportedFiles: z.boolean(),
    unsettledDeliveries: z.boolean(),
    unsupportedWork: z.boolean(),
  }),
  affected: z.strictObject({
    accounts: countSchema,
    categories: countSchema,
    flows: countSchema,
    schedules: countSchema,
    occurrenceChanges: countSchema,
    history: countSchema,
    transactions: countSchema,
    receipts: countSchema,
    shoppingLists: countSchema,
    recipes: countSchema,
    bankConnections: countSchema,
    bankTransactions: countSchema,
  }),
  resources: z
    .strictObject({
      files: countSchema,
      pinnedImages: countSchema,
      backupGenerations: countSchema,
      publishedBackups: countSchema,
      activeJobs: countSchema,
      uncertainJobs: countSchema,
      enabledJobSchedules: countSchema,
    })
    .refine((resources) => resources.pinnedImages <= resources.files)
    .refine(
      (resources) => resources.publishedBackups <= resources.backupGenerations,
    ),
});
export type BudgetDeletionRequest = z.infer<typeof budgetDeletionRequestSchema>;
export type BudgetDeletionImpact = z.infer<typeof budgetDeletionImpactSchema>;

export function matchesBudgetDeletionImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = budgetDeletionRequestSchema.safeParse(request);
  const actual = budgetDeletionImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId
  );
}

export const budgetDisposalReviewSchema = budgetDeletionImpactSchema.pick({
  scopeRevision: true,
  resourceToken: true,
});
