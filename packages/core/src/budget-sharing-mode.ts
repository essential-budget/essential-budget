import { z } from "zod";
import { budgetSharingModeSchema } from "./budgets.js";
import {
  countSchema,
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const identity = {
  command: z.literal("budget-sharing-mode.set"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  mode: budgetSharingModeSchema,
};

/** The revision binds the reviewed grants and invitations, never client authority. */
export const budgetSharingModeCommandSchema = z.strictObject({
  ...identity,
  expectedVersion: versionSchema,
  expectedScopeRevision: countSchema,
});

export const budgetSharingModeReceiptSchema = z
  .strictObject({
    ...identity,
    actorId: uuidSchema,
    previousMode: budgetSharingModeSchema,
    budgetVersion: versionSchema,
    removedMembers: countSchema,
    cancelledInvitations: countSchema,
    committedAt: instantSchema,
    scopeRevision: positionSchema,
  })
  .refine(
    ({ mode, removedMembers, cancelledInvitations }) =>
      mode === "personal" ||
      (removedMembers === 0 && cancelledInvitations === 0),
  );

export type BudgetSharingModeCommand = z.infer<
  typeof budgetSharingModeCommandSchema
>;
export type BudgetSharingModeReceipt = z.infer<
  typeof budgetSharingModeReceiptSchema
>;

/** A committed historical result never promises current grouping or access. */
export function matchesBudgetSharingModeReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetSharingModeCommandSchema.safeParse(input),
    receipt = budgetSharingModeReceiptSchema.safeParse(output),
    actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  if (
    actual.requestId !== expected.requestId ||
    actual.budgetId !== expected.budgetId ||
    actual.actorId !== actor.data ||
    actual.mode !== expected.mode ||
    actual.scopeRevision - expected.expectedScopeRevision !== 1
  )
    return false;
  const changed =
    actual.mode !== actual.previousMode ||
    actual.removedMembers > 0 ||
    actual.cancelledInvitations > 0;
  return actual.budgetVersion - expected.expectedVersion === (changed ? 1 : 0);
}
