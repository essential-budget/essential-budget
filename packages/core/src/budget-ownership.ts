import { z } from "zod";
import { uuidSchema, versionSchema } from "./primitives.js";

export const budgetOwnershipRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});
export const budgetOwnershipSchema = z.strictObject({
  budgetId: uuidSchema,
  version: versionSchema,
  ownerCount: versionSchema,
});
export type BudgetOwnership = z.infer<typeof budgetOwnershipSchema>;

/** A display snapshot is bound to its request; deletion still checks current owners. */
export function matchesBudgetOwnership(
  request: unknown,
  result: unknown,
): boolean {
  const expected = budgetOwnershipRequestSchema.safeParse(request);
  const actual = budgetOwnershipSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId
  );
}
