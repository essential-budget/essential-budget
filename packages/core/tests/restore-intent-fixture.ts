export const restoreIntentId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const id = restoreIntentId;
export function restoreIntentFixture() {
  const request = {
    requestId: id(1),
    stageId: id(2),
    preferences: {
      settings: "keep-current",
      notifications: "use-backup",
      expectedSha256: "a".repeat(64),
    },
  } as const;
  const devicePreferences = {
    language: "es",
    formatLocale: "es-MX",
    theme: "dark",
    fontScale: 1.25,
  } as const;
  const summary = {
    stageIds: [id(2), id(3)],
    sourceRows: 7,
    budgets: 1,
    images: 1,
    personalStageId: id(3),
  };
  const intent = {
    format: 1,
    request,
    expected: {
      stages: 2,
      sourceRows: 7,
      budgets: 1,
      images: 1,
      personal: true,
    },
    devicePreferences,
  } as const;
  const receipt = { requestId: id(1), jobId: id(4) };
  const job = {
    id: id(4),
    scope: { kind: "personal", id: id(5) },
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
  } as const;
  const pending = { requestId: id(1), stageId: id(2), job, publication: null };
  const budgets = [id(6)];
  const complete = {
    ...pending,
    job: {
      ...job,
      state: "succeeded",
      attempts: 1,
      progressDone: 1,
      finishedAt: job.createdAt,
    },
    publication: {
      state: "published",
      requestId: id(1),
      stageId: id(2),
      selectedStages: 2,
      sourceRows: 7,
      budgets,
      images: 1,
      preferences: { settings: "keep-current", notifications: "use-backup" },
      personalRevision: 5,
    },
  } as const;
  return {
    request,
    devicePreferences,
    summary,
    intent,
    receipt,
    pending,
    complete,
    userId: id(5),
    submission: { request, summary, devicePreferences },
    record: { intent, receipt },
  };
}
