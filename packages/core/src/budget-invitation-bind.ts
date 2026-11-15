import { z } from "zod";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const identity = {
  command: z.literal("budget-invitation.bind"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  invitationId: uuidSchema,
};
export const budgetInvitationBindCommandSchema = z.strictObject({
  ...identity,
  expectedVersion: versionSchema,
});
export const budgetInvitationBindReceiptSchema = z
  .strictObject({
    ...identity,
    actorId: uuidSchema,
    recipientId: uuidSchema,
    invitationVersion: versionSchema.min(2),
    boundAt: instantSchema,
    scopeRevision: positionSchema,
  })
  .refine(({ actorId, recipientId }) => actorId !== recipientId);
export type BudgetInvitationBindCommand = z.infer<
  typeof budgetInvitationBindCommandSchema
>;
export type BudgetInvitationBindReceipt = z.infer<
  typeof budgetInvitationBindReceiptSchema
>;

/** Explicit binding confirms identity only; it grants no membership or access. */
export function matchesBudgetInvitationBindReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetInvitationBindCommandSchema.safeParse(input);
  const receipt = budgetInvitationBindReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  return (
    receipt.data.actorId === actor.data &&
    receipt.data.requestId === command.data.requestId &&
    receipt.data.budgetId === command.data.budgetId &&
    receipt.data.invitationId === command.data.invitationId &&
    receipt.data.invitationVersion - command.data.expectedVersion === 1
  );
}
