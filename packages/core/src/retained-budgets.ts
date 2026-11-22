import { z } from "zod";
import { storedEntityNameSchema } from "./entity-fields.js";
import {
  countSchema,
  currencySchema,
  instantSchema,
  uuidSchema,
} from "./primitives.js";

export const retainedBudgetCursorSchema = z.strictObject({
  deletedAt: instantSchema,
  budgetId: uuidSchema,
});
export const retainedBudgetsRequestSchema = z.strictObject({
  limit: countSchema.min(1).max(50),
  cursor: retainedBudgetCursorSchema.nullable(),
});
export const retainedBudgetSchema = retainedBudgetCursorSchema.extend({
  name: storedEntityNameSchema,
  currency: currencySchema,
  publishedBackups: countSchema.positive(),
});
export const retainedBudgetsPageSchema = z.strictObject({
  budgets: z.array(retainedBudgetSchema).max(50),
  nextCursor: retainedBudgetCursorSchema.nullable(),
});
export type RetainedBudget = z.infer<typeof retainedBudgetSchema>;
export type RetainedBudgetsRequest = z.infer<
  typeof retainedBudgetsRequestSchema
>;
export type RetainedBudgetsPage = z.infer<typeof retainedBudgetsPageSchema>;

/** A scoped page must continue the exact reviewed cursor without repeats or reversal. */
export function matchesRetainedBudgetsPage(
  request: unknown,
  reply: unknown,
): boolean {
  const input = retainedBudgetsRequestSchema.safeParse(request);
  const result = retainedBudgetsPageSchema.safeParse(reply);
  if (!input.success || !result.success) return false;
  if (result.data.budgets.length > input.data.limit) return false;
  const seen = new Set<string>();
  let previous = input.data.cursor;
  if (previous) seen.add(previous.budgetId);
  for (const budget of result.data.budgets) {
    if (
      seen.has(budget.budgetId) ||
      (previous !== null &&
        (budget.deletedAt > previous.deletedAt ||
          (budget.deletedAt === previous.deletedAt &&
            budget.budgetId >= previous.budgetId)))
    )
      return false;
    seen.add(budget.budgetId);
    previous = budget;
  }
  const next = result.data.nextCursor;
  if (next === null) return true;
  const last = result.data.budgets.at(-1);
  return (
    last !== undefined &&
    result.data.budgets.length === input.data.limit &&
    next.budgetId === last.budgetId &&
    next.deletedAt === last.deletedAt
  );
}
