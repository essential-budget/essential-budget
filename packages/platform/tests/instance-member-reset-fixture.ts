import {
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
} from "@essential-budget/core/instance-member-reset";
import {
  memberLookupId as id,
  memberLookupResult,
} from "./instance-member-lookup-fixture.js";

const target = memberLookupResult().target;
export const resetIssue = instanceMemberResetIssueSchema.parse({
  command: "instance-member-reset.issue",
  requestId: id(4500),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: target.userId,
    userVersion: target.userVersion,
    membershipVersion: target.membershipVersion,
    email: target.email,
  },
});
export const resetIssueReceipt = instanceMemberResetIssueReceiptSchema.parse({
  command: resetIssue.command,
  requestId: resetIssue.requestId,
  target: resetIssue.target,
  actorId: id(1),
  instanceId: id(3),
  resetId: id(4501),
  scopeRevision: 1,
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
});
