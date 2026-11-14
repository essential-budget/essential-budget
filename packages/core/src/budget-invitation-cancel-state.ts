import {
  budgetSharingInvitationsSnapshot,
  type BudgetSharingInvitation,
} from "./budget-sharing-invitations.js";
import {
  budgetInvitationCancelCommandSchema,
  type BudgetInvitationCancelCommand,
} from "./budget-invitation-cancel.js";

/** Presentation only; a pending cancellation never changes accepted membership. */
export function optimisticBudgetInvitationCancellations(
  input: unknown,
  pending: readonly BudgetInvitationCancelCommand[],
): ReadonlyArray<Readonly<BudgetSharingInvitation>> {
  const sharing = budgetSharingInvitationsSnapshot(input);
  if (sharing.permission !== "owner") return sharing.invitations;
  const commands = pending.map((command) =>
    budgetInvitationCancelCommandSchema.parse(command),
  );
  return Object.freeze(
    sharing.invitations.filter(
      (invitation) =>
        !commands.some(
          (command) =>
            command.budgetId === sharing.budgetId &&
            command.invitationId === invitation.id &&
            command.expectedVersion === invitation.version,
        ),
    ),
  );
}
