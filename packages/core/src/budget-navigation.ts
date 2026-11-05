import { z } from "zod";
import {
  countSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const orderedBudgetIds = z
  .array(uuidSchema)
  .refine((ids) => new Set(ids).size === ids.length);

/** Personal navigation never changes another member's budget or ordering. */
export const budgetNavigationSchema = z
  .strictObject({
    selectedBudgetId: uuidSchema.nullable(),
    orderedBudgetIds,
    version: versionSchema,
    scopeRevision: countSchema,
  })
  .refine(
    (state) =>
      state.selectedBudgetId === null ||
      state.orderedBudgetIds.includes(state.selectedBudgetId),
  );
const envelope = { requestId: uuidSchema, expectedVersion: versionSchema };
export const budgetNavigationCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("budget.select"),
    ...envelope,
    budgetId: uuidSchema.nullable(),
  }),
  z.strictObject({
    command: z.literal("budget.reorder"),
    ...envelope,
    orderedBudgetIds,
  }),
]);
export const budgetNavigationReceiptSchema = budgetNavigationSchema.safeExtend({
  requestId: uuidSchema,
  scopeRevision: positionSchema,
});
export type BudgetNavigation = z.infer<typeof budgetNavigationSchema>;
export type BudgetNavigationCommand = z.infer<
  typeof budgetNavigationCommandSchema
>;
export type BudgetNavigationReceipt = z.infer<
  typeof budgetNavigationReceiptSchema
>;

/** An unchanged request may keep its version; a changed request advances once. */
export function matchesBudgetNavigationReceipt(
  input: unknown,
  output: unknown,
): boolean {
  const command = budgetNavigationCommandSchema.safeParse(input);
  const receipt = budgetNavigationReceiptSchema.safeParse(output);
  if (
    !command.success ||
    !receipt.success ||
    command.data.requestId !== receipt.data.requestId
  )
    return false;
  const request = command.data;
  const result = receipt.data;
  if (
    result.version !== request.expectedVersion &&
    result.version - request.expectedVersion !== 1
  )
    return false;
  return request.command === "budget.select"
    ? result.selectedBudgetId === request.budgetId
    : result.orderedBudgetIds.length === request.orderedBudgetIds.length &&
        result.orderedBudgetIds.every(
          (id, index) => id === request.orderedBudgetIds[index],
        );
}
