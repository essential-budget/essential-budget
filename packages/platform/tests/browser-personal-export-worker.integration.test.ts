import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserPersonalExportWorker,
  type PersonalExportWorkerPort,
} from "../src/browser-personal-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import type {
  PersonalExportsCapability,
  PersonalImageDownloadsCapability,
} from "../src/capability-contracts.js";
import {
  personalExportContextSchema,
  personalExportResultSchema,
} from "@essential-budget/core/personal-export";
import {
  personalWorkerReplySchema,
  type PersonalWorkerStart,
} from "@essential-budget/core/personal-export-worker";
import { personalPortableKinds } from "@essential-budget/core/portable-manifest";
import { platformError } from "@essential-budget/core/errors";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
const capture = personalExportContextSchema.parse({
  exportId: id(1),
  sourceId: id(2),
  scope: "personal-assets",
  capturedAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2027-01-01T00:00:00.000Z",
  rowCount: 1,
  byteCount: 2,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
    "user-settings": 1,
  },
});
const input = { material, devicePreferences: null };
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
  const execute = vi.fn<PersonalExportsCapability["execute"]>(
    async (_context, request) =>
      personalExportResultSchema.parse(
        request.operation === "begin"
          ? {
              operation: "begin",
              requestId: request.requestId,
              exportId: capture.exportId,
            }
          : request.operation === "discard"
            ? {
                operation: "discard",
                exportId: capture.exportId,
                state: "absent",
                removed: 1,
              }
            : request.operation === "read"
              ? {
                  operation: "read",
                  exportId: capture.exportId,
                  entity: "user-settings",
                  offset: 0,
                  rows: 1,
                  byteCount: 2,
                  bytes: "eAo=",
                  sha256: "a".repeat(64),
                  next: null,
                }
              : { ...capture, operation: "renew" },
      ),
  );
  const imageRead = vi.fn<PersonalImageDownloadsCapability["read"]>(
    async () => new Uint8Array([1, 2, 3]),
  );
  const workers: Array<{
    observer: Parameters<PersonalExportWorkerPort["listen"]>[0];
    command?: PersonalWorkerStart;
    rpc?: ArchiveDeliveryPort;
    replies: unknown[];
    stop: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  }> = [];
  const ports: ArchiveDeliveryPort[] = [];
  let serial = 100;
  const capability = createBrowserPersonalExportWorker({
    connection,
    scope,
    exports: { execute },
    images: { read: imageRead },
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
          scope: "personal-assets",
          generationId: capture.exportId,
          sourceId: capture.sourceId,
          createdAt: capture.capturedAt,
          key: {
            keyId: material.keyId,
            recipient: material.recipient,
            identitySha256: material.identitySha256,
          },
          firstPage: {
            id: id(8),
            ciphertextBytes: 200,
            ciphertextSha256: "b".repeat(64),
          },
          pageCount: 1,
          partCount: 1,
          imageCount: 0,
          contents: capture.contents,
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
    execute,
    imageRead,
    workers,
    capability,
    current,
    ready,
    finish,
  };
}
describe("active-session personal archive Worker ownership", () => {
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
  it("releases capture before delivery, verifies replies and always terminates the Worker", async () => {
    const h = setup();
    const deliver = vi.fn(async () => {
      expect(h.execute.mock.calls.at(-1)?.[1].operation).toBe("discard");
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
      operation: "read",
      request: {
        operation: "read",
        exportId: capture.exportId,
        cursor: { row: 1, byte: 0 },
        limitBytes: 4194304,
      },
    });
    await vi.waitFor(() => expect(worker.replies).toHaveLength(1));
    expect(personalWorkerReplySchema.parse(worker.replies[0])).toMatchObject({
      state: "read",
      sequence: 1,
      part: { bytes: "eAo=" },
    });
    h.ready(worker);
    await expect(result).resolves.toEqual({
      delivery: "delivered",
      cleanup: "complete",
      captureRelease: "confirmed",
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
    expect(h.execute).not.toHaveBeenCalled();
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
  it("refuses Worker mutations, wrong captures and overlapping reads", async () => {
    for (const mode of ["write", "capture", "overlap"] as const) {
      const h = setup(),
        pending =
          deferred<Awaited<ReturnType<PersonalExportsCapability["execute"]>>>();
      const original = h.execute.getMockImplementation()!;
      h.execute.mockImplementation((context, request, options) =>
        request.operation === "read" && mode === "overlap"
          ? pending.promise
          : original(context, request, options),
      );
      const result = h.capability.run(h.context, input, async () => {}),
        checked = expect(result).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      const worker = await h.current();
      const call = {
        jobId: worker.command!.job.id,
        sequence: 1,
        operation: "read",
        request:
          mode === "write"
            ? { operation: "discard", exportId: capture.exportId }
            : {
                operation: "read",
                exportId: mode === "capture" ? id(9) : capture.exportId,
                cursor: { row: 1, byte: 0 },
                limitBytes: 4194304,
              },
      };
      worker.rpc!.postMessage(call);
      if (mode === "overlap") worker.rpc!.postMessage({ ...call, sequence: 2 });
      await checked;
      pending.resolve(
        personalExportResultSchema.parse({
          operation: "read",
          exportId: capture.exportId,
          entity: "user-settings",
          offset: 0,
          rows: 1,
          byteCount: 2,
          bytes: "eAo=",
          sha256: "a".repeat(64),
          next: null,
        }),
      );
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });
  it("clears a late image result after cancellation and never transfers it", async () => {
    const h = setup(),
      pending = deferred<Uint8Array<ArrayBuffer>>(),
      owner = new AbortController();
    h.imageRead.mockReturnValue(pending.promise);
    const result = h.capability.run(h.context, input, async () => {}, {
        signal: owner.signal,
      }),
      checked = expect(result).rejects.toMatchObject({ code: "cancelled" });
    const worker = await h.current();
    worker.rpc!.postMessage({
      jobId: worker.command!.job.id,
      sequence: 1,
      operation: "image",
      image: {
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
    await vi.waitFor(() => expect(h.imageRead).toHaveBeenCalledOnce());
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
});
