import {
  budgetInvitationIssueCommandSchema,
  budgetInvitationIssueReceiptSchema,
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
  budgetInvitationBindCommandSchema,
  budgetInvitationBindReceiptSchema,
} from "@essential-budget/core";
import { memberId as id } from "./budget-members-fixture.js";
export const invitationIssueCommand = budgetInvitationIssueCommandSchema.parse({
  command: "budget-invitation.issue",
  requestId: id(1000),
  budgetId: id(20),
  email: "recipient@example.invalid",
  role: "view",
});
export const invitationIssueReceipt = budgetInvitationIssueReceiptSchema.parse({
  ...invitationIssueCommand,
  actorId: id(1),
  invitationId: id(30),
  recipientId: id(2),
  created: true,
  invitationVersion: 1,
  createdAt: "2026-11-14T12:00:00.000Z",
  expiresAt: null,
  scopeRevision: 1,
});
export const invitationRoleCommand = budgetInvitationRoleCommandSchema.parse({
  command: "budget-invitation.role.set",
  requestId: id(1002),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  role: "edit",
});
export const invitationRoleReceipt = budgetInvitationRoleReceiptSchema.parse({
  command: invitationRoleCommand.command,
  requestId: invitationRoleCommand.requestId,
  budgetId: invitationRoleCommand.budgetId,
  invitationId: invitationRoleCommand.invitationId,
  role: invitationRoleCommand.role,
  actorId: id(1),
  invitationVersion: 2,
  changedAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 2,
});

export const invitationBindCommand = budgetInvitationBindCommandSchema.parse({
  command: "budget-invitation.bind",
  requestId: id(1004),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
});
export const invitationBindReceipt = budgetInvitationBindReceiptSchema.parse({
  command: invitationBindCommand.command,
  requestId: invitationBindCommand.requestId,
  budgetId: invitationBindCommand.budgetId,
  invitationId: invitationBindCommand.invitationId,
  actorId: id(1),
  recipientId: id(2),
  invitationVersion: 2,
  boundAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 2,
});
