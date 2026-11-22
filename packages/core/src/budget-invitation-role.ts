import { z } from "zod";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

import { budgetPermissionSchema } from "./budgets.js";

const identity = {
  command: z.literal("budget-invitation.role.set"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  invitationId: uuidSchema,
  role: budgetPermissionSchema,
};
export const budgetInvitationRoleCommandSchema = z.strictObject({
  ...identity,
  expectedVersion: versionSchema,
});
export const budgetInvitationRoleReceiptSchema = z.strictObject({
  ...identity,
  actorId: uuidSchema,
  invitationVersion: versionSchema.min(2),
  changedAt: instantSchema,
  scopeRevision: positionSchema,
});
export type BudgetInvitationRoleCommand = z.infer<
  typeof budgetInvitationRoleCommandSchema
>;
export type BudgetInvitationRoleReceipt = z.infer<
  typeof budgetInvitationRoleReceiptSchema
>;

/** Pending role intent never acknowledges a change to accepted membership. */
export function matchesBudgetInvitationRoleReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetInvitationRoleCommandSchema.safeParse(input);
  const receipt = budgetInvitationRoleReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  return (
    actual.actorId === actor.data &&
    actual.requestId === expected.requestId &&
    actual.budgetId === expected.budgetId &&
    actual.invitationId === expected.invitationId &&
    actual.role === expected.role &&
    actual.invitationVersion - expected.expectedVersion === 1
  );
}
