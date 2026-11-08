import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserBudgetExportWorker,
  type BudgetExportWorkerPort,
} from "../src/browser-budget-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import type {
  BackupDownloadLeaseCapability,
  BackupExportMetadataCapability,
} from "../src/capability-contracts.js";
import { backupDownloadReadySchema } from "@essential-budget/core/backup-download-lease";
import { backupExportResultSchema } from "@essential-budget/core/backup-export-metadata";
import type { createHostedBackupDownload } from "../src/hosted-backup-download.js";
import {
  budgetWorkerReplySchema,
  type BudgetWorkerStart,
} from "@essential-budget/core/budget-export-worker";
import { budgetPortableKinds } from "@essential-budget/core/portable-manifest";
import { platformError } from "@essential-budget/core/errors";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64);
const identity = { downloadId: id(1), generationId: id(2) };
const key = {
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: hash,
};
const contents = {
  ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
  budget: 1,
  "budget-guard": 1,
};
const contextFixture = {
  state: "export-context",
  downloadId: id(1),
  manifest: {
    format: "essential-budget-hosted-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: id(2),
    sourceId: id(4),
    sourceRevision: 0,
    capturedAt: "2026-11-01T12:00:00.000Z",
    currencyLocked: true,
    key,
    firstPage: { id: id(5), ciphertextBytes: 512, ciphertextSha256: hash },
    pageCount: 1,
    dataPartCount: 4,
    imageCount: 0,
    rowCount: 2,
    byteCount: 200,
    contents,
  },
};
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const held = {
  state: "download-ready",
  ...identity,
  requestId: id(6),
  budgetId: id(4),
  capturedAt: contextFixture.manifest.capturedAt,
  expiresAt: "2026-11-01T12:02:00.000Z",
  rowCount: 2,
  byteCount: 200,
  imageCount: 0,
  material: {
    ...key,
    format: "essential-budget-recovery-key-v1",
    encryptedIdentity: btoa(header + "x".repeat(107)),
  },
  root: { id: id(7), ciphertextBytes: 512, ciphertextSha256: hash },
};

const readyLease = backupDownloadReadySchema.parse(held);
const input = { budgetId: held.budgetId, generationId: held.generationId };
const page = backupExportResultSchema.parse({
  state: "export-page",
  ...identity,
  cursor: null,
  entries: [
    {
      kind: "data",
      position: 1,
      id: id(20),
      entity: "budget",
      offset: 0,
      rows: 1,
      plaintextBytes: 100,
      plaintextSha256: hash,
      ciphertextBytes: 300,
      ciphertextSha256: hash,
    },
  ],
  next: null,
});
const pageRequest = {
  operation: "page",
  ...identity,
  cursor: null,
  limit: 256,
};
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  vi.useRealTimers();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(acknowledgeCancel = true) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(5), mode: "hosted" });
  const context = scope.bind(connection, {
    state: "ready",
    mode: "hosted",
    instanceId: id(6),
    user: { id: id(2), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  let requestId = id(0);
  const lease = vi.fn<BackupDownloadLeaseCapability["lease"]>(
    async (_context, request) => {
      if (request.operation === "begin") requestId = request.requestId;
      return request.operation === "release"
        ? { state: "download-ended", downloadId: held.downloadId, requestId }
        : { ...readyLease, requestId };
    },
  );
  const metadata = vi.fn<BackupExportMetadataCapability["read"]>(
    async (_context, request) =>
      backupExportResultSchema.parse(
        request.operation === "context"
          ? {
              state: "export-context",
              downloadId: held.downloadId,
              manifest: contextFixture.manifest,
            }
          : page,
      ),
  );
  const download = vi.fn<ReturnType<typeof createHostedBackupDownload>["read"]>(
    async () => new Uint8Array([1, 2, 3]),
  );
  const workers: Array<{
    observer: Parameters<BudgetExportWorkerPort["listen"]>[0];
    command?: BudgetWorkerStart;
    rpc?: ArchiveDeliveryPort;
    replies: unknown[];
    stop: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  }> = [];
  const ports: ArchiveDeliveryPort[] = [];
  let serial = 100;
  const capability = createBrowserBudgetExportWorker({
    connection,
    scope,
    leases: { lease },
    metadata: { read: metadata },
    download: { read: download },
    createId: () => id(serial++),
    now: Date.now,
    createChannel: () => new MessageChannel(),
    createWorker() {
      const stop = vi.fn(),
        terminate = vi.fn();
      let current: (typeof workers)[number];
      return {
        listen(observer) {
          current = { observer, replies: [], stop, terminate };
          workers.push(current);
          return stop;
        },
        terminate,
        post(command, transferred) {
          current.command = command;
          current.rpc = transferred[0]!;
          ports.push(current.rpc);
          current.rpc.addEventListener("message", (event) => {
            const value: unknown = "data" in event ? event.data : undefined;
            if (
              typeof value === "object" &&
              value !== null &&
              "operation" in value &&
              value.operation === "cancel"
            ) {
              if (acknowledgeCancel)
                current.observer.message(
                  {
                    jobId: command.job.id,
                    state: "failed",
                    error: platformError("cancelled"),
                  },
                  [],
                );
            } else current.replies.push(value);
          });
          current.rpc.start();
        },
      };
    },
  });
  cleanup.push(() => {
    scope.clear();
    for (const port of ports) port.close();
  });
  async function current() {
    await vi.waitFor(() => expect(workers.at(-1)?.command).toBeDefined());
    return workers.at(-1)!;
  }
  function ready(
    worker: (typeof workers)[number],
    change: Record<string, unknown> = {},
  ) {
    const channel = new MessageChannel();
    ports.push(channel.port1, channel.port2);
    const jobId = worker.command!.job.id;
    worker.observer.message(
      {
        state: "ready",
        jobId,
        offer: { id: jobId, bytes: 500 },
        manifest: {
          format: "essential-budget-portable-v1",
          contentVersion: 1,
          scope: "budget",
          generationId: held.generationId,
          sourceId: held.budgetId,
          createdAt: held.capturedAt,
          currencyLocked: true,
          key,
          firstPage: {
            id: id(50),
            ciphertextBytes: 512,
            ciphertextSha256: hash,
          },
          pageCount: 1,
          partCount: 4,
          imageCount: 0,
          contents,
        },
        ...change,
      },
      [channel.port2],
    );
  }
  function finish(worker: (typeof workers)[number], extra = {}) {
    worker.observer.message(
      {
        state: "complete",
        jobId: worker.command!.job.id,
        delivery: "delivered",
        cleanup: "complete",
        ...extra,
      },
      [],
    );
  }
  return {
    scope,
    context,
    lease,
    metadata,
    download,
    workers,
    capability,
    current,
    ready,
    finish,
  };
}
describe("active-session budget archive Worker ownership", () => {
  it("refuses and closes unexpected transferred ports on a failed notice", async () => {
    const h = setup(),
      channel = new MessageChannel();
    cleanup.push(() => {
      channel.port1.close();
      channel.port2.close();
    });
    const closed = vi.spyOn(channel.port2, "close");
    const result = h.capability.run(h.context, input, async () => {});
    const checked = expect(result).rejects.toMatchObject({
      code: "recovery_invalid",
    });
    const worker = await h.current();
    worker.observer.message(
      {
        jobId: worker.command!.job.id,
        state: "failed",
        error: platformError("denied"),
      },
      [channel.port2],
    );
    await checked;
    expect(closed).toHaveBeenCalled();
  });
  it("accepts an ended Worker's terminal receipt during cancellation without waiting for a lost peer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup(false);
    const result = h.capability.run(h.context, input, async () => {
      h.scope.clear();
      h.finish(h.workers[0]!, { delivery: "cancelled" });
    });
    const checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    const worker = await h.current();
    h.ready(worker);
    await vi.advanceTimersByTimeAsync(1);
    try {
      expect(worker.terminate).toHaveBeenCalledOnce();
    } finally {
      await vi.advanceTimersByTimeAsync(10001);
      await checked;
    }
  });
  it("refuses completion before the delivery handoff begins", async () => {
    const h = setup(),
      deliver = vi.fn(async () => {});
    const result = h.capability.run(h.context, input, deliver);
    const checked = expect(result).rejects.toMatchObject({
      code: "recovery_invalid",
    });
    const worker = await h.current();
    h.ready(worker);
    h.finish(worker);
    await checked;
    expect(deliver).not.toHaveBeenCalled();
  });
  it("releases hold before delivery, verifies replies and always terminates the Worker", async () => {
    const h = setup();
    const deliver = vi.fn(async () => {
      expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
      h.finish(h.workers[0]!);
    });
    const result = h.capability.run(h.context, input, deliver),
      worker = await h.current();
    await expect(
      h.capability.run(h.context, input, deliver),
    ).rejects.toMatchObject({ code: "retry_later" });
    worker.rpc!.postMessage({
      jobId: worker.command!.job.id,
      sequence: 1,
      operation: "metadata",
      request: pageRequest,
    });
    await vi.waitFor(() => expect(worker.replies).toHaveLength(1));
    expect(budgetWorkerReplySchema.parse(worker.replies[0])).toMatchObject({
      state: "metadata",
      sequence: 1,
      result: page,
    });
    const transferred = new Uint8Array([1, 2, 3]);
    h.download.mockResolvedValueOnce(transferred);
    worker.rpc!.postMessage({
      jobId: worker.command!.job.id,
      sequence: 2,
      operation: "download",
      reference: {
        operation: "image",
        generationId: held.generationId,
        objectId: id(21),
        metadata: {
          mimeType: "image/png",
          sha256: hash,
          byteSize: 3,
          width: 1,
          height: 1,
        },
      },
    });
    await vi.waitFor(() => expect(worker.replies).toHaveLength(2));
    expect(budgetWorkerReplySchema.parse(worker.replies[1])).toMatchObject({
      state: "download",
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(transferred.byteLength).toBe(0);
    h.ready(worker);
    await expect(result).resolves.toEqual({
      delivery: "delivered",
      cleanup: "complete",
      holdRelease: "confirmed",
    });
    expect(deliver).toHaveBeenCalledOnce();
    expect(worker.stop).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("refuses malformed input and cancelled scope before creating a Worker", async () => {
    const h = setup(),
      deliver = vi.fn(async () => {}),
      owner = new AbortController();
    owner.abort();
    await expect(
      h.capability.run(
        h.context,
        { ...input, accessToken: "synthetic" },
        deliver,
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.capability.run(h.context, input, deliver, { signal: owner.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    h.scope.clear();
    await expect(
      h.capability.run(h.context, input, deliver),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.workers).toHaveLength(0);
    expect(h.lease).not.toHaveBeenCalled();
  });
  it("refuses another job, replayed progress and forged ready source before delivery", async () => {
    for (const mode of ["job", "progress", "ready"] as const) {
      const h = setup(),
        deliver = vi.fn(async () => {});
      const result = h.capability.run(h.context, input, deliver),
        checked = expect(result).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      const worker = await h.current();
      if (mode === "job")
        worker.observer.message(
          { state: "progress", jobId: id(9), sequence: 1 },
          [],
        );
      else if (mode === "progress") {
        for (let n = 0; n < 2; n++)
          worker.observer.message(
            { state: "progress", jobId: worker.command!.job.id, sequence: 1 },
            [],
          );
      } else h.ready(worker, { offer: { id: id(9), bytes: 500 } });
      await checked;
      expect(deliver).not.toHaveBeenCalled();
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });
  it("refuses Worker mutations, wrong generations and overlapping reads", async () => {
    for (const mode of ["write", "generation", "overlap"] as const) {
      const h = setup(),
        pending =
          deferred<
            Awaited<ReturnType<BackupExportMetadataCapability["read"]>>
          >();
      const original = h.metadata.getMockImplementation()!;
      h.metadata.mockImplementation((context, request, options) =>
        request.operation === "page" && mode === "overlap"
          ? pending.promise
          : original(context, request, options),
      );
      const result = h.capability.run(h.context, input, async () => {}),
        checked = expect(result).rejects.toMatchObject({
          code: mode === "write" ? "recovery_failed" : "recovery_invalid",
        });
      const worker = await h.current();
      const call = {
        jobId: worker.command!.job.id,
        sequence: 1,
        operation: "metadata",
        request:
          mode === "write"
            ? { operation: "release", downloadId: held.downloadId }
            : {
                ...pageRequest,
                generationId:
                  mode === "generation" ? id(99) : held.generationId,
              },
      };
      worker.rpc!.postMessage(call);
      if (mode === "overlap") worker.rpc!.postMessage({ ...call, sequence: 2 });
      await checked;
      pending.resolve(page);
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });
  it("clears a late image result after cancellation and never transfers it", async () => {
    const h = setup(),
      pending = deferred<Uint8Array<ArrayBuffer>>(),
      owner = new AbortController();
    h.download.mockReturnValue(pending.promise);
    const result = h.capability.run(h.context, input, async () => {}, {
        signal: owner.signal,
      }),
      checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    const worker = await h.current();
    worker.rpc!.postMessage({
      jobId: worker.command!.job.id,
      sequence: 1,
      operation: "download",
      reference: {
        operation: "image",
        generationId: held.generationId,
        objectId: id(9),
        metadata: {
          mimeType: "image/png",
          sha256: "a".repeat(64),
          byteSize: 3,
          width: 1,
          height: 1,
        },
      },
    });
    await vi.waitFor(() => expect(h.download).toHaveBeenCalledOnce());
    owner.abort();
    await checked;
    const bytes = new Uint8Array([1, 2, 3]);
    pending.resolve(bytes);
    await vi.waitFor(() => expect(bytes).toEqual(new Uint8Array(3)));
    expect(worker.replies).toHaveLength(0);
  });
  it("ends an active delivery when its session changes", async () => {
    const h = setup(),
      deliver = vi.fn(async () => {
        h.scope.clear();
      });
    const result = h.capability.run(h.context, input, deliver),
      checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    const worker = await h.current();
    h.ready(worker);
    await checked;
    expect(deliver).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("preserves Worker failure and releases the busy slot for retry", async () => {
    const h = setup(),
      deliver = vi.fn(async () => {});
    const result = h.capability.run(h.context, input, deliver),
      checked = expect(result).rejects.toMatchObject({
        code: "recovery_storage",
      });
    const worker = await h.current();
    worker.observer.message(
      {
        jobId: worker.command!.job.id,
        state: "failed",
        error: platformError("recovery_storage"),
      },
      [],
    );
    await checked;
    const retry = h.capability.run(h.context, input, deliver),
      rejected = expect(retry).rejects.toMatchObject({
        code: "recovery_failed",
      });
    await vi.waitFor(() => expect(h.workers).toHaveLength(2));
    h.workers[1]!.observer.error();
    await rejected;
    expect(
      h.workers.every((value) => value.terminate.mock.calls.length === 1),
    ).toBe(true);
  });
  it("bounds a silent Worker and terminates even when cancellation is not acknowledged", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup(false),
      result = h.capability.run(h.context, input, async () => {}),
      checked = expect(result).rejects.toMatchObject({ code: "retry_later" });
    const worker = await h.current();
    await vi.advanceTimersByTimeAsync(120001);
    await vi.advanceTimersByTimeAsync(10001);
    await checked;
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("refuses denied or changed captured metadata and releases the hold before any Worker", async () => {
    for (const mode of ["denied", "changed"] as const) {
      const h = setup();
      if (mode === "denied")
        h.metadata.mockRejectedValueOnce(platformError("denied"));
      else
        h.metadata.mockResolvedValueOnce(
          backupExportResultSchema.parse({
            ...contextFixture,
            manifest: { ...contextFixture.manifest, generationId: id(99) },
          }),
        );
      await expect(
        h.capability.run(h.context, input, async () => {}),
      ).rejects.toMatchObject({
        code: mode === "denied" ? "denied" : "invalid_input",
      });
      expect(h.workers).toHaveLength(0);
      expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    }
  });
  it("bounds a silent context read and fences its late reply without creating a Worker", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup(),
      pending =
        deferred<Awaited<ReturnType<BackupExportMetadataCapability["read"]>>>();
    h.metadata.mockReturnValueOnce(pending.promise);
    const result = h.capability.run(h.context, input, async () => {}),
      checked = expect(result).rejects.toMatchObject({ code: "retry_later" });
    await vi.waitFor(() => expect(h.metadata).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(10001);
    await checked;
    pending.resolve(backupExportResultSchema.parse(contextFixture));
    await Promise.resolve();
    expect(h.workers).toHaveLength(0);
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels a context read immediately when its session changes", async () => {
    const h = setup();
    h.metadata.mockReturnValueOnce(new Promise(() => {}));
    const result = h.capability.run(h.context, input, async () => {}),
      checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(h.metadata).toHaveBeenCalledOnce());
    h.scope.clear();
    await checked;
    expect(h.workers).toHaveLength(0);
    expect(h.metadata.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  });
  it("cancels before delivery when renewal returns a different immutable generation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup();
    const original = h.lease.getMockImplementation()!;
    let renewals = 0;
    h.lease.mockImplementation(async (context, request, options) => {
      const reply = await original(context, request, options);
      return request.operation === "renew" &&
        ++renewals > 1 &&
        reply.state === "download-ready"
        ? { ...reply, generationId: id(99) }
        : reply;
    });
    const deliver = vi.fn(async () => {}),
      result = h.capability.run(h.context, input, deliver),
      checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    const worker = await h.current();
    await vi.advanceTimersByTimeAsync(45001);
    await checked;
    expect(deliver).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
  });
});
