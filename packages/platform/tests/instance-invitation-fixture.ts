import {
  instanceInvitationIssueCommandSchema,
  instanceInvitationRevokeCommandSchema,
  instanceInvitationIssueReceiptSchema,
  instanceInvitationRevokeReceiptSchema,
} from "@essential-budget/core";
import { memberId as id } from "./budget-members-fixture.js";
export const instanceIssueCommand = instanceInvitationIssueCommandSchema.parse({
  command: "instance-invitation.issue",
  requestId: id(3100),
  tokenDigest: "ab".repeat(32),
});
export const instanceRevokeCommand =
  instanceInvitationRevokeCommandSchema.parse({
    command: "instance-invitation.revoke",
    requestId: id(3101),
    invitationId: id(900),
    expectedVersion: 1,
  });
export const instanceIssueReceipt = instanceInvitationIssueReceiptSchema.parse({
  command: instanceIssueCommand.command,
  requestId: instanceIssueCommand.requestId,
  actorId: id(1),
  instanceId: id(3),
  invitationId: id(900),
  invitationVersion: 1,
  role: "member",
  createdAt: "2026-11-15T12:00:00.000Z",
  expiresAt: "2026-11-22T12:00:00.000Z",
  scopeRevision: 8,
});
export const instanceRevokeReceipt =
  instanceInvitationRevokeReceiptSchema.parse({
    command: instanceRevokeCommand.command,
    requestId: instanceRevokeCommand.requestId,
    actorId: id(1),
    instanceId: id(3),
    invitationId: id(900),
    invitationVersion: 2,
    revokedAt: "2026-11-16T12:00:00.000Z",
    scopeRevision: 9,
  });
