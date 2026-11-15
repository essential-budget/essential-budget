import {
  pendingBudgetInvitationsSnapshot,
  type PendingBudgetInvitation,
} from "./budget-invitations.js";
import {
  budgetInvitationResponseCommandSchema,
  type BudgetInvitationResponseCommand,
} from "./budget-invitation-response.js";

/** Presentation only; responding never optimistically grants access or changes blocks. */
export function optimisticBudgetInvitationResponses(
  input: unknown,
  pending: readonly BudgetInvitationResponseCommand[],
): ReadonlyArray<Readonly<PendingBudgetInvitation>> {
  const inbox = pendingBudgetInvitationsSnapshot(input);
  const commands = pending.map((command) =>
    budgetInvitationResponseCommandSchema.parse(command),
  );
  return Object.freeze(
    inbox.invitations.filter(
      (invitation) =>
        !commands.some(
          (command) =>
            command.budgetId === invitation.budgetId &&
            command.invitationId === invitation.id &&
            command.expectedVersion === invitation.version &&
            command.expectedRole === invitation.role,
        ),
    ),
  );
}
