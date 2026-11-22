import {
  budgetSharingInvitationsResultSchema,
  budgetInvitationCancelCommandSchema,
  budgetInvitationCancelReceiptSchema,
} from "@essential-budget/core";
import { memberId as id } from "./budget-members-fixture.js";

export function sharingInvitationsFixture(actorId = id(1), budgetId = id(20)) {
  return budgetSharingInvitationsResultSchema.parse({
    actorId,
    budgetId,
    budgetVersion: 1,
    permission: "owner",
    shareDetailsVisibleToAll: false,
    scopeRevision: 7,
    invitations: [
      {
        id: id(30),
        recipientId: null,
        recipientEmail: "recipient@example.invalid",
        inviterId: id(1),
        inviterEmail: "owner@example.invalid",
        role: "view",
        createdAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2026-11-02T00:00:00.000Z",
        version: 1,
      },
    ],
  });
}
export const invitationCancelCommand =
  budgetInvitationCancelCommandSchema.parse({
    command: "budget-invitation.cancel",
    requestId: id(1000),
    budgetId: id(20),
    invitationId: id(30),
    expectedVersion: 1,
  });
export const invitationCancelReceipt =
  budgetInvitationCancelReceiptSchema.parse({
    command: invitationCancelCommand.command,
    requestId: invitationCancelCommand.requestId,
    budgetId: invitationCancelCommand.budgetId,
    invitationId: invitationCancelCommand.invitationId,
    actorId: id(1),
    invitationVersion: 2,
    scopeRevision: 8,
    revokedAt: "2026-11-14T12:00:00.000Z",
  });
