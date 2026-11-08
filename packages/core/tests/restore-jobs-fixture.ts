import { id } from "./fixtures.js";
export const restoreCommit = {
  requestId: id(1),
  stageId: id(2),
  preferences: {
    settings: "keep-current",
    notifications: "use-backup",
    expectedSha256: "a".repeat(64),
  },
};
export const restoreJob = {
  id: id(3),
  scope: { kind: "personal", id: id(4) },
  kind: "backup.restore",
  state: "queued",
  attempts: 0,
  maxAttempts: 5,
  nextRunAt: "2026-01-02T03:04:05.000Z",
  progressDone: 0,
  progressTotal: 1,
  cancelRequestedAt: null,
  finishedAt: null,
  error: null,
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:05.000Z",
  version: 1,
};
export const restorePending = {
  requestId: id(1),
  stageId: id(2),
  job: restoreJob,
  publication: null,
};
export const restoreCompleted = {
  ...restorePending,
  job: {
    ...restoreJob,
    state: "succeeded",
    attempts: 1,
    progressDone: 1,
    finishedAt: restoreJob.createdAt,
  },
  publication: {
    state: "published",
    requestId: id(1),
    stageId: id(2),
    selectedStages: 2,
    sourceRows: 7,
    budgets: [id(5)],
    images: 0,
    preferences: { settings: "keep-current", notifications: "use-backup" },
    personalRevision: 5,
  },
};
