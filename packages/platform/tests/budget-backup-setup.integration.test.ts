import { afterEach, expect, it, vi } from "vitest";
import {
  sessionContextSchema,
  backupGenerationSchema,
  jobStatusSchema,
  type BackupGenerationPage,
  type BackupJobPage,
} from "@essential-budget/core";
import { recoveryKeyReadResultSchema } from "@essential-budget/core/recovery-enrollment";
import { platformError } from "@essential-budget/core/errors";
import type { BudgetBackupIntent } from "@essential-budget/core/budget-backup-controls";
import type {
  BackupManagementCapability,
  JobCapability,
  RecoveryKeysCapability,
} from "../src/capability-contracts.js";
import { createBudgetBackupSetup } from "../src/budget-backup-setup.js";
import { createAdapterScope } from "../src/adapter-scope.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context = sessionContextSchema.parse({
  connectionId: id(1),
  instanceId: id(2),
  userId: id(3),
  mode: "hosted",
  generation: 1,
});
const now = "2026-11-01T12:00:00.000Z",
  budgetId = id(10),
  jobId = id(30);
const generation = backupGenerationSchema.parse({
  id: id(20),
  scope: { kind: "budget", budgetId },
  kind: "logical",
  parentId: null,
  state: "published",
  formatVersion: 1,
  schemaChecksum: "a".repeat(64),
  keyFingerprint: "b".repeat(64),
  manifestSha256: "c".repeat(64),
  verifiedAt: now,
  publishedAt: now,
  createdAt: now,
  version: 1,
});
const completed = jobStatusSchema.parse({
  id: jobId,
  scope: { kind: "budget", id: budgetId },
  kind: "backup.generate",
  state: "succeeded",
  attempts: 1,
  maxAttempts: 5,
  nextRunAt: now,
  progressDone: 2,
  progressTotal: 2,
  cancelRequestedAt: null,
  finishedAt: now,
  error: null,
  createdAt: now,
  updatedAt: now,
  version: 2,
});
const key = recoveryKeyReadResultSchema.parse({
  state: "ready",
  key: {
    format: "essential-budget-recovery-key-v1",
    keyId: id(40),
    budgetId,
    recipient: "age1" + "q".repeat(58),
    identitySha256: "a".repeat(64),
    encryptedIdentity: btoa(
      `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
        "x".repeat(107),
    ),
    version: 1,
    createdAt: now,
  },
});
const close: Array<() => void> = [];
afterEach(() => {
  for (const dispose of close.splice(0)) dispose();
  vi.useRealTimers();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(
  records = new Map<string, BudgetBackupIntent>(),
  retained = false,
  slots: Parameters<typeof createBudgetBackupSetup>[0]["slots"] = {
    free: () => true,
    released: async () => {},
  },
) {
  const lifetime = new AbortController();
  let serial = 100;
  const list = vi.fn<BackupManagementCapability["list"]>(async () => ({
    budgetId,
    currentGenerationId: generation.id,
    generations: [generation],
    nextCursor: null,
  }));
  const jobs = vi.fn<BackupManagementCapability["jobs"]>(async () => ({
    budgetId,
    jobs: [{ job: completed, generationId: generation.id }],
    nextCursor: null,
  }));
  const create = vi.fn<BackupManagementCapability["create"]>(
    async (_context, request) => ({ requestId: request.requestId, jobId }),
  );
  const readJob = vi.fn<JobCapability["read"]>(async () => completed);
  const cancel = vi.fn<JobCapability["cancel"]>(async (_context, request) => ({
    requestId: request.requestId,
    job: completed,
  }));
  const readKey = vi.fn<RecoveryKeysCapability["read"]>(async () => key);
  const journal = {
    read: vi.fn(() => [...records.values()]),
    put: vi.fn((value: BudgetBackupIntent) => {
      records.set(value.requestId, value);
    }),
    remove: vi.fn((requestId: string) => {
      records.delete(requestId);
    }),
  };
  const controller = createBudgetBackupSetup({
    context,
    budgetId,
    retained,
    lifetime: lifetime.signal,
    backups: { list, jobs, create, read: async () => generation },
    jobs: { read: readJob, cancel },
    keys: {
      rotate: async () => {
        throw new Error("Unexpected rotation");
      },
      read: readKey,
      enroll: async () => {
        throw new Error("not invoked");
      },
    },
    journal,
    slots,
    createId: () => id(serial++),
  });
  close.push(controller.dispose);
  return {
    controller,
    lifetime,
    list,
    jobs,
    create,
    readJob,
    cancel,
    readKey,
    journal,
    records,
  };
}
it("starts independent authoritative reads together and never exposes encrypted key material", async () => {
  const h = setup(),
    g = deferred<BackupGenerationPage>(),
    j = deferred<BackupJobPage>(),
    k = deferred<typeof key>();
  h.list.mockReturnValueOnce(g.promise);
  h.jobs.mockReturnValueOnce(j.promise);
  h.readKey.mockReturnValueOnce(k.promise);
  const run = h.controller.refresh();
  expect(h.list).toHaveBeenCalledOnce();
  expect(h.jobs).toHaveBeenCalledOnce();
  expect(h.readKey).toHaveBeenCalledOnce();
  expect(h.controller.getSnapshot().generations).toBeNull();
  g.resolve({
    budgetId,
    currentGenerationId: generation.id,
    generations: [generation],
    nextCursor: null,
  });
  j.resolve({ budgetId, jobs: [], nextCursor: null });
  k.resolve(key);
  await run;
  expect(h.controller.getSnapshot()).toMatchObject({
    key: "ready",
    operation: null,
    generations: { generations: [generation] },
  });
  expect(JSON.stringify(h.controller.getSnapshot())).not.toContain(
    "encryptedIdentity",
  );
});
it("persists creation intent before admission and removes it only after an exact receipt", async () => {
  const h = setup();
  await h.controller.refresh();
  h.create.mockImplementation(async (_context, request) => {
    expect(h.records.get(request.requestId)).toEqual({
      requestId: request.requestId,
      budgetId,
    });
    expect(h.controller.getSnapshot().activeJob).toBeNull();
    return { requestId: request.requestId, jobId };
  });
  await h.controller.create();
  expect(h.records.size).toBe(0);
  expect(h.controller.getSnapshot().activeJob).toEqual(completed);
  expect(h.readJob).toHaveBeenCalledOnce();
});
it("reopens a lost creation reply using the same durable request instead of another job", async () => {
  const h = setup();
  await h.controller.refresh();
  h.create.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
  await expect(h.controller.create()).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  const intent = [...h.records.values()][0]!;
  h.controller.dispose();
  const retry = setup(h.records);
  await retry.controller.refresh();
  await expect(retry.controller.create()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(retry.create).not.toHaveBeenCalled();
  await retry.controller.confirmPending();
  expect(retry.create.mock.calls[0]?.[1].requestId).toBe(intent.requestId);
  expect(retry.records.size).toBe(0);
});
it("retains malformed receipt and storage-removal failures for exact replay", async () => {
  for (const mode of ["receipt", "storage"] as const) {
    const h = setup();
    await h.controller.refresh();
    if (mode === "receipt")
      h.create.mockImplementationOnce(async () => ({
        requestId: id(99),
        jobId,
      }));
    else
      h.journal.remove.mockImplementationOnce(() => {
        throw new Error("synthetic storage failure");
      });
    await expect(h.controller.create()).rejects.toBeDefined();
    expect(h.records.size).toBe(1);
    await h.controller.confirmPending();
    expect(h.create.mock.calls[0]?.[1]).toEqual(h.create.mock.calls[1]?.[1]);
    expect(h.records.size).toBe(0);
  }
});
it("distinguishes missing keys, denied reads, corrupt tracking and storage refusal", async () => {
  const missing = setup();
  missing.readKey.mockResolvedValue({ state: "missing", budgetId });
  await missing.controller.refresh();
  expect(missing.controller.getSnapshot().key).toBe("missing");
  await expect(missing.controller.create()).rejects.toMatchObject({
    code: "recovery_required",
  });
  expect(missing.create).not.toHaveBeenCalled();
  const denied = setup();
  denied.readKey.mockRejectedValue(platformError("denied"));
  await expect(denied.controller.refresh()).rejects.toMatchObject({
    code: "denied",
  });
  expect(denied.controller.getSnapshot()).toMatchObject({
    key: "unknown",
    generations: null,
    jobs: null,
  });
  const corrupt = setup();
  corrupt.journal.read.mockImplementation(() => {
    throw new Error("synthetic corrupt tracking");
  });
  await expect(corrupt.controller.refresh()).rejects.toBeDefined();
  expect(corrupt.list).not.toHaveBeenCalled();
  const refused = setup();
  await refused.controller.refresh();
  refused.journal.put.mockImplementation(() => {
    throw new Error("synthetic storage refusal");
  });
  await expect(refused.controller.create()).rejects.toBeDefined();
  expect(refused.create).not.toHaveBeenCalled();
});
it("bounds pending observation and lets the user stop checking without cancelling the server job", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const h = setup(),
    queued = {
      ...completed,
      state: "queued" as const,
      attempts: 0,
      finishedAt: null,
    };
  h.readJob.mockResolvedValue(queued);
  await h.controller.refresh();
  const run = h.controller.create();
  await vi.advanceTimersByTimeAsync(7001);
  await run;
  expect(h.readJob).toHaveBeenCalledTimes(8);
  expect(h.controller.getSnapshot().activeJob?.state).toBe("queued");
  expect(h.cancel).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  const pending = deferred<typeof completed>();
  h.readJob.mockReturnValueOnce(pending.promise);
  const check = h.controller.check(jobId),
    assertion = expect(check).rejects.toMatchObject({ code: "cancelled" });
  h.controller.stopChecking();
  await assertion;
  pending.resolve(completed);
  expect(h.cancel).not.toHaveBeenCalled();
  expect(h.controller.getSnapshot().activeJob?.state).toBe("queued");
});
it("fences late reads after sign-out and bounds a silent creation without dropping its intent", async () => {
  const h = setup(),
    p = deferred<BackupGenerationPage>();
  h.list.mockReturnValueOnce(p.promise);
  const run = h.controller.refresh(),
    checked = expect(run).rejects.toMatchObject({ code: "cancelled" });
  h.lifetime.abort();
  await checked;
  p.resolve({
    budgetId,
    currentGenerationId: generation.id,
    generations: [generation],
    nextCursor: null,
  });
  await Promise.resolve();
  expect(h.controller.getSnapshot()).toMatchObject({
    closed: true,
    generations: null,
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const silent = setup();
  await silent.controller.refresh();
  silent.create.mockReturnValueOnce(new Promise(() => {}));
  const creating = silent.controller.create(),
    failed = expect(creating).rejects.toMatchObject({ code: "retry_later" });
  await vi.advanceTimersByTimeAsync(10001);
  await failed;
  expect(silent.records.size).toBe(1);
  expect(silent.readJob).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it("retains the committed job identity when refresh fails after admission", async () => {
  const h = setup();
  await h.controller.refresh();
  h.list.mockRejectedValueOnce(platformError("retry_later"));
  await expect(h.controller.create()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.records.size).toBe(0);
  expect(h.controller.getSnapshot()).toMatchObject({
    trackingJobId: jobId,
    activeJob: null,
  });
});
it("rechecks a cancellation version conflict instead of replaying a permanently stale version", async () => {
  const h = setup();
  await h.controller.refresh();
  let version = 1;
  h.readJob.mockImplementation(async () => ({
    ...completed,
    state: "queued",
    finishedAt: null,
    attempts: 0,
    version,
  }));
  h.cancel.mockImplementation(async (_context, request) => {
    if (request.expectedVersion !== 2) {
      version = 2;
      throw platformError("version_conflict");
    }
    return {
      requestId: request.requestId,
      job: {
        ...completed,
        version: 3,
        state: "cancelled",
        cancelRequestedAt: now,
      },
    };
  });
  await expect(h.controller.cancelJob(jobId)).rejects.toMatchObject({
    code: "version_conflict",
  });
  await h.controller.cancelJob(jobId);
  expect(h.cancel.mock.calls.map((call) => call[1].expectedVersion)).toEqual([
    1, 2,
  ]);
  expect(h.controller.getSnapshot().activeJob?.state).toBe("cancelled");
});

it("preserves uncertain cancellation identity and recognizes an already finished job", async () => {
  const h = setup();
  await h.controller.refresh();
  await h.controller.cancelJob(jobId);
  expect(h.cancel).not.toHaveBeenCalled();
  h.readJob.mockResolvedValue({
    ...completed,
    state: "running",
    finishedAt: null,
  });
  h.cancel.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
  await expect(h.controller.cancelJob(jobId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(h.controller.getSnapshot().cancellingJobId).toBe(jobId);
  await expect(h.controller.cancelJob(id(99))).rejects.toMatchObject({
    code: "retry_later",
  });
  await h.controller.cancelJob(jobId);
  expect(h.cancel.mock.calls[0]?.[1]).toEqual(h.cancel.mock.calls[1]?.[1]);
  expect(h.controller.getSnapshot().cancellingJobId).toBeNull();
});
it("paginates each history independently and rejects foreign or stale operation results", async () => {
  const h = setup();
  const many = Array.from({ length: 50 }, (_, index) => ({
    ...generation,
    id: id(1000 - index),
  }));
  const cursor = { id: many.at(-1)!.id, createdAt: now };
  h.list.mockResolvedValueOnce({
    budgetId,
    currentGenerationId: many[0]!.id,
    generations: many,
    nextCursor: cursor,
  });
  await h.controller.refresh();
  h.list.mockResolvedValueOnce({
    budgetId,
    currentGenerationId: many[0]!.id,
    generations: [{ ...generation, id: id(900) }],
    nextCursor: null,
  });
  await h.controller.olderGenerations();
  expect(h.list.mock.calls.at(-1)?.[1].cursor).toEqual(cursor);
  expect(h.controller.getSnapshot().generations?.generations).toHaveLength(1);
  expect(h.jobs).toHaveBeenCalledOnce();
  await expect(h.controller.olderJobs()).rejects.toMatchObject({
    code: "invalid_input",
  });
  h.list.mockResolvedValueOnce({
    budgetId: id(99),
    currentGenerationId: null,
    generations: [],
    nextCursor: null,
  });
  await expect(h.controller.refresh()).rejects.toMatchObject({
    code: "invalid_input",
  });
  h.readJob.mockResolvedValueOnce({
    ...completed,
    scope: { kind: "budget", id: id(99) },
  });
  await expect(h.controller.check(jobId)).rejects.toMatchObject({
    code: "invalid_input",
  });
});

it("reads retained generations and jobs without live keys or creation journals", async () => {
  const intent = { requestId: id(800), budgetId };
  const h = setup(new Map([[intent.requestId, intent]]), true);
  const g = deferred<BackupGenerationPage>(),
    j = deferred<BackupJobPage>();
  h.list.mockReturnValueOnce(g.promise);
  h.jobs.mockReturnValueOnce(j.promise);
  const work = h.controller.refresh();
  expect(h.list).toHaveBeenCalledOnce();
  expect(h.jobs).toHaveBeenCalledOnce();
  expect(h.readKey).not.toHaveBeenCalled();
  g.resolve({
    budgetId,
    currentGenerationId: generation.id,
    generations: [generation],
    nextCursor: null,
  });
  j.resolve({
    budgetId,
    jobs: [{ job: completed, generationId: generation.id }],
    nextCursor: null,
  });
  await work;
  expect(h.controller.getSnapshot()).toMatchObject({
    retained: true,
    key: "unknown",
    pending: [],
    generations: { generations: [generation] },
  });
  for (const run of [
    () => h.controller.create(),
    () => h.controller.confirmPending(),
    () => h.controller.check(jobId),
    () => h.controller.cancelJob(jobId),
  ]) {
    await expect(run()).rejects.toMatchObject({ code: "denied" });
  }
  for (const effect of [
    h.create,
    h.readJob,
    h.cancel,
    h.readKey,
    h.journal.read,
    h.journal.put,
    h.journal.remove,
  ])
    expect(effect).not.toHaveBeenCalled();
  expect([...h.records.values()]).toEqual([intent]);
});
it("clears retained financial state when current recovery authority is lost", async () => {
  const h = setup(new Map(), true);
  await h.controller.refresh();
  h.list.mockRejectedValueOnce(platformError("denied"));
  await expect(h.controller.refresh()).rejects.toMatchObject({
    code: "denied",
  });
  expect(h.controller.getSnapshot()).toMatchObject({
    retained: true,
    generations: null,
    jobs: null,
    key: "unknown",
    error: { code: "denied" },
    operation: null,
  });
  expect(h.readKey).not.toHaveBeenCalled();
});
it("fences a retained read after the session closes", async () => {
  const h = setup(new Map(), true),
    g = deferred<BackupGenerationPage>();
  h.list.mockReturnValueOnce(g.promise);
  const work = h.controller.refresh();
  h.lifetime.abort();
  g.resolve({
    budgetId,
    currentGenerationId: generation.id,
    generations: [generation],
    nextCursor: null,
  });
  await expect(work).rejects.toMatchObject({ code: "cancelled" });
  expect(h.controller.getSnapshot()).toMatchObject({
    closed: true,
    retained: true,
    generations: null,
    jobs: null,
  });
});

/** Reads take real slots, as the data adapter does, so an early start is refused here too. */
function sharedSlots(retained = false) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(1), mode: "hosted" });
  const h = setup(undefined, retained, {
    free: (wanted) => scope.hasDataSlots(connection, wanted),
    released: (signal) => scope.dataSlotReleased(connection, signal),
  });
  const admit =
    <A extends unknown[], T>(answer: (...input: A) => Promise<T>) =>
    async (...input: A) => {
      const slot = scope.acquireData(connection);
      try {
        await Promise.resolve();
        return await answer(...input);
      } finally {
        slot.release();
      }
    };
  h.list.mockImplementation(admit(h.list.getMockImplementation()!));
  h.jobs.mockImplementation(admit(h.jobs.getMockImplementation()!));
  h.readKey.mockImplementation(admit(h.readKey.getMockImplementation()!));
  return { ...h, take: () => scope.acquireData(connection) };
}
it("waits for room beside background reads instead of failing the whole screen", async () => {
  const h = sharedSlots(),
    background = [h.take(), h.take()];
  const run = h.controller.refresh();
  await Promise.resolve();
  expect(h.list).not.toHaveBeenCalled();
  expect(h.controller.getSnapshot()).toMatchObject({
    operation: "reading",
    error: null,
  });
  background[0]!.release();
  await run;
  expect(h.list).toHaveBeenCalledOnce();
  expect(h.controller.getSnapshot()).toMatchObject({
    key: "ready",
    operation: null,
    error: null,
  });
  background[1]!.release();
});
it("keeps waiting when background work takes a released slot first", async () => {
  const h = sharedSlots(),
    background = [h.take(), h.take()];
  const run = h.controller.refresh();
  await Promise.resolve();
  background.shift()!.release();
  background.push(h.take());
  await new Promise((done) => setTimeout(done));
  expect(h.list).not.toHaveBeenCalled();
  for (const slot of background) slot.release();
  await run;
  expect(h.controller.getSnapshot()).toMatchObject({ error: null });
});
it("starts retained reads with only two slots free", async () => {
  const h = sharedSlots(true),
    background = [h.take(), h.take()];
  await h.controller.refresh();
  expect(h.list).toHaveBeenCalledOnce();
  expect(h.readKey).not.toHaveBeenCalled();
  for (const slot of background) slot.release();
});
it("stops waiting after ten seconds and when the screen closes", async () => {
  vi.useFakeTimers();
  const busy = sharedSlots();
  busy.take();
  busy.take();
  const late = expect(busy.controller.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  await vi.advanceTimersByTimeAsync(10001);
  await late;
  expect(busy.list).not.toHaveBeenCalled();
  const closed = sharedSlots();
  closed.take();
  closed.take();
  const cancelled = expect(closed.controller.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  closed.controller.dispose();
  await cancelled;
  expect(closed.list).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
