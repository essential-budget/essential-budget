import { z } from "zod";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const identity = {
  command: z.literal("budget-invitation.cancel"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  invitationId: uuidSchema,
};
export const budgetInvitationCancelCommandSchema = z.strictObject({
  ...identity,
  expectedVersion: versionSchema,
});
export const budgetInvitationCancelReceiptSchema = z.strictObject({
  ...identity,
  actorId: uuidSchema,
  invitationVersion: versionSchema.min(2),
  revokedAt: instantSchema,
  scopeRevision: positionSchema,
});
export type BudgetInvitationCancelCommand = z.infer<
  typeof budgetInvitationCancelCommandSchema
>;
export type BudgetInvitationCancelReceipt = z.infer<
  typeof budgetInvitationCancelReceiptSchema
>;

/** Historical cancellation never acknowledges removal of accepted membership. */
export function matchesBudgetInvitationCancelReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetInvitationCancelCommandSchema.safeParse(input);
  const receipt = budgetInvitationCancelReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  return (
    actual.actorId === actor.data &&
    actual.requestId === expected.requestId &&
    actual.budgetId === expected.budgetId &&
    actual.invitationId === expected.invitationId &&
    actual.invitationVersion - expected.expectedVersion === 1
  );
}
