import { z } from "zod";
import {
  budgetInvitationIssueCommandSchema,
  budgetInvitationIssueReceiptSchema,
  matchesBudgetInvitationIssueReceipt,
} from "./budget-invitation-issue.js";
import {
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
  matchesBudgetInvitationRoleReceipt,
  type BudgetInvitationRoleCommand,
} from "./budget-invitation-role.js";
import {
  budgetInvitationBindCommandSchema,
  budgetInvitationBindReceiptSchema,
  matchesBudgetInvitationBindReceipt,
} from "./budget-invitation-bind.js";
import {
  budgetSharingInvitationsSnapshot,
  type BudgetSharingInvitation,
} from "./budget-sharing-invitations.js";

export const budgetInvitationWriteCommandSchema = z.discriminatedUnion(
  "command",
  [
    budgetInvitationIssueCommandSchema,
    budgetInvitationRoleCommandSchema,
    budgetInvitationBindCommandSchema,
  ],
);
export const budgetInvitationWriteReceiptSchema = z.discriminatedUnion(
  "command",
  [
    budgetInvitationIssueReceiptSchema,
    budgetInvitationRoleReceiptSchema,
    budgetInvitationBindReceiptSchema,
  ],
);
export type BudgetInvitationWriteCommand = z.infer<
  typeof budgetInvitationWriteCommandSchema
>;
export type BudgetInvitationWriteReceipt = z.infer<
  typeof budgetInvitationWriteReceiptSchema
>;

export function matchesBudgetInvitationWriteReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const parsed = budgetInvitationWriteCommandSchema.safeParse(input);
  if (!parsed.success) return false;
  return parsed.data.command === "budget-invitation.issue"
    ? matchesBudgetInvitationIssueReceipt(parsed.data, output, actorId)
    : parsed.data.command === "budget-invitation.role.set"
      ? matchesBudgetInvitationRoleReceipt(parsed.data, output, actorId)
      : matchesBudgetInvitationBindReceipt(parsed.data, output, actorId);
}

/** Local admission only; current SQL identity/version checks remain authoritative. */
export function budgetInvitationWritesOverlap(
  first: unknown,
  second: unknown,
  current: unknown,
): boolean {
  const left = budgetInvitationWriteCommandSchema.parse(first);
  const right = budgetInvitationWriteCommandSchema.parse(second);
  const sharing = budgetSharingInvitationsSnapshot(current);
  if (left.budgetId !== right.budgetId || left.budgetId !== sharing.budgetId)
    return false;
  if (left.command === "budget-invitation.issue") {
    if (right.command === "budget-invitation.issue")
      return left.email === right.email;
    return sharing.invitations.some(
      (row) =>
        row.id === right.invitationId &&
        row.recipientEmail?.toLowerCase() === left.email,
    );
  }
  if (right.command !== "budget-invitation.issue")
    return left.invitationId === right.invitationId;
  return sharing.invitations.some(
    (row) =>
      row.id === left.invitationId &&
      row.recipientEmail?.toLowerCase() === right.email,
  );
}

/** Pending issuance creates no server row; optimism changes only an exact pending role. */
export function optimisticBudgetInvitationWrites(
  input: unknown,
  pending: readonly BudgetInvitationWriteCommand[],
): ReadonlyArray<Readonly<BudgetSharingInvitation>> {
  const sharing = budgetSharingInvitationsSnapshot(input);
  const commands = pending.map((command) =>
    budgetInvitationWriteCommandSchema.parse(command),
  );
  if (sharing.permission !== "owner") return sharing.invitations;
  return Object.freeze(
    sharing.invitations.map((invitation) => {
      const command = commands.find(
        (candidate): candidate is BudgetInvitationRoleCommand =>
          candidate.command === "budget-invitation.role.set" &&
          candidate.budgetId === sharing.budgetId &&
          candidate.invitationId === invitation.id &&
          candidate.expectedVersion === invitation.version,
      );
      return command
        ? Object.freeze({ ...invitation, role: command.role })
        : invitation;
    }),
  );
}
