import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { categoryEntitySchema } from "./categories.js";
import { flowEntitySchema } from "./flows.js";
import { budgetPermissionSchema } from "./budgets.js";
import { countSchema, uuidSchema } from "./primitives.js";

export const budgetContentsRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});
const scopeSchema = z.object({ budgetId: uuidSchema });
function contentsSchema<
  Row extends z.ZodType<{ id: string; budgetId: string }>,
>(row: Row) {
  return z
    .strictObject({
      budgetId: uuidSchema,
      permission: budgetPermissionSchema,
      scopeRevision: countSchema,
      items: z.array(row),
    })
    .refine(
      (value) =>
        value.items.every((item) => item.budgetId === value.budgetId) &&
        new Set(value.items.map((item) => item.id)).size === value.items.length,
    );
}
export const accountListResultSchema = contentsSchema(accountEntitySchema);
export const categoryListResultSchema = contentsSchema(categoryEntitySchema);
export const flowListResultSchema = contentsSchema(flowEntitySchema);
export type AccountListResult = z.infer<typeof accountListResultSchema>;
export type CategoryListResult = z.infer<typeof categoryListResultSchema>;
export type FlowListResult = z.infer<typeof flowListResultSchema>;

/** Correlate an already schema-validated collection with the requested budget. */
export function matchesBudgetContentsRequest(
  request: unknown,
  result: unknown,
): boolean {
  const expected = budgetContentsRequestSchema.safeParse(request);
  const actual = scopeSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId
  );
}
