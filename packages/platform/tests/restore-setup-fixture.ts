import { vi } from "vitest";
import { sessionContextSchema } from "@essential-budget/core";
import { createBrowserRestoreJournal } from "../src/restore-journal.js";
import { createRestoreSetup } from "../src/restore-setup.js";
import type { createBrowserPortableRestore } from "../src/browser-portable-restore.js";
import type {
  RestoreJobsCapability,
  RestoreAdmissionCapability,
} from "../src/capability-contracts.js";

export function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}
export function restoreSetupFixture() {
  const f = restoreIntentFixture(),
    storage = memoryStorage();
  const journal = createBrowserRestoreJournal(storage, {
    instance: "synthetic-group",
    user: f.userId,
  });
  const context = sessionContextSchema.parse({
    connectionId: id(10),
    mode: "hosted",
    generation: 1,
    instanceId: id(11),
    userId: f.userId,
  });
  const lifetime = new AbortController();
  const archive = vi.fn<ReturnType<typeof createBrowserPortableRestore>["run"]>(
    async (_context, _value, choose, options = {}) => {
      const signal = options.signal ?? new AbortController().signal;
      options.progress?.({ phase: "review", file: 2, files: 2 });
      await choose(
        {
          summary: f.summary,
          devicePreferences: f.devicePreferences,
          preferences: {
            stageId: f.request.stageId,
            personalStageId: f.summary.personalStageId,
            sha256: "a".repeat(64),
            settingsVersion: f.pending.job.createdAt,
            notificationsVersion: f.pending.job.createdAt,
            notificationKindCount: 2,
          },
        },
        signal,
      );
      if (signal.aborted) throw new Error("Cancelled fixture selection");
      options.committing?.(f.submission);
      return {
        ...f.submission,
        receipt: f.receipt,
        archiveCleanup: ["complete"],
        stageRelease: ["confirmed"],
      };
    },
  );
  const commit = vi.fn<RestoreJobsCapability["commit"]>(async () => f.receipt);
  const read = vi.fn<RestoreJobsCapability["read"]>(async () =>
    structuredClone(f.complete),
  );
  const resolve = vi.fn<RestoreAdmissionCapability["resolve"]>(async () => ({
    state: "prepared",
    requestId: f.request.requestId,
    stageId: f.request.stageId,
  }));
  const adopt = vi.fn(async () => {}),
    published = vi.fn(async () => {});
  const create = () =>
    createRestoreSetup({
      context,
      lifetime: lifetime.signal,
      archive: { run: archive },
      jobs: { commit, read },
      admission: { resolve },
      journal,
      adopt,
      published,
    });
  return {
    ...f,
    storage,
    journal,
    context,
    lifetime,
    archive,
    commit,
    read,
    resolve,
    adopt,
    published,
    create,
  };
}

export const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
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
