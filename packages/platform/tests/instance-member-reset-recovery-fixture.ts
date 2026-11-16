export const resetRecoveryId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const id = resetRecoveryId;
export const resetRecoveryScope = {
  projectReference: "a".repeat(20),
  connectionId: id(1),
  userId: null,
};
export const resetRecoveryIntent = {
  resetId: id(2),
  requestId: id(3),
  tokenDigest: "cd".repeat(32),
};
export const resetAbsent = {
  command: "instance-member-reset.result",
  resetId: id(2),
  requestId: id(3),
  instanceId: id(4),
  state: "absent",
};
export const resetAttempting = {
  ...resetAbsent,
  state: "attempting",
  attemptedAt: "2026-11-16T12:00:00.000Z",
};
export const resetCommitted = {
  ...resetAttempting,
  state: "committed",
  committedAt: "2026-11-16T12:00:01.000Z",
};
export const resetRefused = {
  ...resetAttempting,
  state: "refused",
  refusedAt: "2026-11-16T12:00:01.000Z",
};
export const resetOriginal = {
  version: 1,
  scope: resetRecoveryScope,
  intent: resetRecoveryIntent,
  outcome: null,
};
