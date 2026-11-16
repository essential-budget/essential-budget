export const ownerRecoveryId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ownerRecoveryScope = {
  projectReference: "a".repeat(20),
  connectionId: ownerRecoveryId(1),
};
export const ownerRecoveryIntent = {
  command: "instance-owner-recovery.issue",
  projectReference: ownerRecoveryScope.projectReference,
  instanceId: ownerRecoveryId(3),
  requestId: ownerRecoveryId(4),
  target: {
    userId: ownerRecoveryId(2),
    userVersion: 2,
    membershipVersion: 3,
    email: "owner@example.test",
  },
  tokenDigest: "ab".repeat(32),
};
export const ownerRecoveryReceipt = {
  command: ownerRecoveryIntent.command,
  projectReference: ownerRecoveryScope.projectReference,
  instanceId: ownerRecoveryIntent.instanceId,
  requestId: ownerRecoveryIntent.requestId,
  resetId: ownerRecoveryId(5),
  target: ownerRecoveryIntent.target,
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
  scopeRevision: 6,
};
