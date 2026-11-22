import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
} from "@essential-budget/core";
import { memberId as id } from "./budget-members-fixture.js";
export const responseCommand = budgetInvitationResponseCommandSchema.parse({
  command: "budget-invitation.respond",
  requestId: id(1006),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  expectedRole: "view",
  action: "accept",
  blockInviter: false,
});
export const responseReceipt = budgetInvitationResponseReceiptSchema.parse({
  command: responseCommand.command,
  requestId: responseCommand.requestId,
  budgetId: responseCommand.budgetId,
  invitationId: responseCommand.invitationId,
  actorId: id(1),
  action: "accept",
  blockInviter: false,
  role: "view",
  memberVersion: 1,
  invitationVersion: 2,
  scopeRevision: 1,
  repliedAt: "2026-11-14T12:00:00.000Z",
});
export const blockedResponseCommand =
  budgetInvitationResponseCommandSchema.parse({
    ...responseCommand,
    requestId: id(1007),
    invitationId: id(31),
    action: "decline",
    blockInviter: true,
  });
export const blockedResponseReceipt =
  budgetInvitationResponseReceiptSchema.parse({
    ...responseReceipt,
    requestId: blockedResponseCommand.requestId,
    invitationId: blockedResponseCommand.invitationId,
    action: "decline",
    blockInviter: true,
    memberVersion: null,
    scopeRevision: 2,
  });
