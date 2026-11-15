import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const identity = {
  command: z.literal("budget-invitation.issue"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  role: budgetPermissionSchema,
};
export const budgetInvitationIssueCommandSchema = z.strictObject({
  ...identity,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});
export const budgetInvitationIssueReceiptSchema = z
  .strictObject({
    ...identity,
    actorId: uuidSchema,
    invitationId: uuidSchema,
    recipientId: uuidSchema.nullable(),
    email: z
      .email()
      .max(254)
      .refine((email) => email === email.toLowerCase()),
    created: z.boolean(),
    invitationVersion: versionSchema,
    createdAt: instantSchema,
    expiresAt: instantSchema.nullable(),
    scopeRevision: positionSchema,
  })
  .refine(
    ({
      created,
      invitationVersion,
      expiresAt,
      createdAt,
      recipientId,
      actorId,
    }) =>
      recipientId !== actorId &&
      (expiresAt === null || expiresAt > createdAt) &&
      (!created || (invitationVersion === 1 && expiresAt === null)),
  );
export type BudgetInvitationIssueCommand = z.infer<
  typeof budgetInvitationIssueCommandSchema
>;
export type BudgetInvitationIssueReceipt = z.infer<
  typeof budgetInvitationIssueReceiptSchema
>;

/** Duplicate success confirms existing intent; it never changes role or recipient binding. */
export function matchesBudgetInvitationIssueReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetInvitationIssueCommandSchema.safeParse(input);
  const receipt = budgetInvitationIssueReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  return (
    receipt.data.actorId === actor.data &&
    receipt.data.requestId === command.data.requestId &&
    receipt.data.budgetId === command.data.budgetId &&
    receipt.data.role === command.data.role &&
    receipt.data.email === command.data.email
  );
}
