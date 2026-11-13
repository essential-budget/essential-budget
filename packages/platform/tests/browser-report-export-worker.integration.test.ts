import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserReportExportWorker,
  type ReportExportWorkerPort,
} from "../src/browser-report-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { ReportWorkerStart } from "@essential-budget/core/report-export-worker";
import { workbookFixtureTable } from "./report-workbook-fixture.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const key = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.useRealTimers();
});
function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(acknowledge = true) {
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
  const ports: ArchiveDeliveryPort[] = [];
  const scopes: Array<{
    controller: AbortController;
    failure?: PlatformError;
    dispose: ReturnType<typeof vi.fn<() => void>>;
  }> = [];
  const workers: Array<{
    observer: Parameters<ReportExportWorkerPort["listen"]>[0];
    command?: ReportWorkerStart;
    control?: ArchiveDeliveryPort;
    stop: ReturnType<typeof vi.fn<() => void>>;
    terminate: ReturnType<typeof vi.fn<() => void>>;
  }> = [];
  let serial = 100;
  const channel = () => {
    const value = new MessageChannel();
    ports.push(value.port1, value.port2);
    return value;
  };
  const captureRead = vi.fn(() => {
    const controller = new AbortController();
    const current: (typeof scopes)[number] = {
      controller,
      dispose: vi.fn(() => controller.abort()),
    };
    scopes.push(current);
    return {
      signal: controller.signal,
      assertActive() {
        if (current.failure) throw current.failure;
        if (controller.signal.aborted) throw platformError("cancelled");
      },
      dispose: current.dispose,
    };
  });
  const capability = createBrowserReportExportWorker({
    connection,
    scope,
    captureRead,
    createId: () => id(serial++),
    now: () => Date.parse("2026-01-01T00:00:00.000Z"),
    createChannel: channel,
    createWorker() {
      let current: (typeof workers)[number];
      return {
        listen(observer) {
          current = { observer, stop: vi.fn(), terminate: vi.fn() };
          workers.push(current);
          return current.stop;
        },
        post(command, transferred) {
          current.command = command;
          const control = transferred[0];
          if (!control) throw new Error("Missing fixture control port");
          current.control = control;
          let replied = false;
          current.control!.addEventListener("message", () => {
            if (acknowledge && !replied) {
              replied = true;
              current.observer.message(
                {
                  jobId: command.job.id,
                  state: "failed",
                  error: platformError("cancelled"),
                },
                [],
              );
            }
          });
          current.control!.start();
        },
        terminate() {
          current.terminate();
          current.control?.close();
        },
      };
    },
  });
  cleanups.push(() => {
    scope.clear();
    for (const port of ports) port.close();
  });
  const request = () => ({
    kind: "csv",
    budgetId: id(7),
    scopeRevision: 4,
    table: workbookFixtureTable(),
  });
  function ready(
    index = workers.length - 1,
    patch: Record<string, unknown> = {},
  ) {
    const worker = workers[index]!,
      command = worker.command!;
    const keyBytes = atob(command.key.encryptedIdentity).length,
      bytes = keyBytes + 201 + 201 + 580;
    const transfer = channel();
    const notice = {
      jobId: command.job.id,
      state: "ready",
      kind: "csv",
      offer: { id: command.job.id, bytes, kind: "report" },
      receipt: {
        bytes,
        sha256: "b".repeat(64),
        key: { bytes: keyBytes, sha256: command.key.identitySha256 },
        manifest: { bytes: 201, sha256: "c".repeat(64) },
        document: { bytes: 201, sha256: "d".repeat(64) },
      },
      ...patch,
    };
    const close = vi.spyOn(transfer.port2, "close");
    worker.observer.message(notice, [transfer.port2]);
    return { notice, close };
  }
  function complete(index = workers.length - 1) {
    const worker = workers[index]!;
    worker.observer.message(
      {
        jobId: worker.command!.job.id,
        state: "complete",
        delivery: "delivered",
        cleanup: "complete",
      },
      [],
    );
  }
  return {
    scope,
    context,
    capability,
    workers,
    scopes,
    captureRead,
    request,
    ready,
    complete,
    channel,
  };
}
describe("parent report Worker and delivery lifetime", () => {
  it("captures mutable input and key, validates readiness and terminates after committed delivery", async () => {
    const f = setup(),
      request = f.request(),
      material = { ...key };
    const delivered = vi.fn(async () => {
      f.complete();
    });
    const running = f.capability.run(f.context, request, material, delivered);
    request.table.rows = [];
    material.identitySha256 = "f".repeat(64);
    const offered = f.ready();
    expect(await running).toEqual({
      delivery: "delivered",
      cleanup: "complete",
      bytes: offered.notice.offer.bytes,
    });
    expect(f.workers[0]!.command!.input.table.rows.length).toBe(4);
    expect(f.workers[0]!.command!.key.identitySha256).toBe(key.identitySha256);
    expect(delivered).toHaveBeenCalledOnce();
    expect(offered.close).toHaveBeenCalled();
    expect(f.workers[0]!.stop).toHaveBeenCalledOnce();
    expect(f.workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
  });
  it("rejects invalid input, pre-cancellation and changed sessions before creating a Worker", async () => {
    const f = setup(),
      deliver = vi.fn();
    await expect(
      f.capability.run(f.context, {}, key, deliver),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      f.capability.run(f.context, f.request(), {}, deliver),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      f.capability.run(f.context, f.request(), key, deliver, {
        signal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    f.scope.clear();
    await expect(
      f.capability.run(f.context, f.request(), key, deliver),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.workers).toHaveLength(0);
    expect(deliver).not.toHaveBeenCalled();
  });
  it("keeps one operation and releases busy state after cancellation so a fresh capture can run", async () => {
    const f = setup(),
      owner = new AbortController(),
      deliver = vi.fn();
    const running = f.capability.run(f.context, f.request(), key, deliver, {
      signal: owner.signal,
    });
    const rejected = expect(running).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(
      f.capability.run(f.context, f.request(), key, deliver),
    ).rejects.toMatchObject({ code: "retry_later" });
    owner.abort();
    await rejected;
    expect(deliver).not.toHaveBeenCalled();
    const next = f.capability.run(f.context, f.request(), key, async () => {
      f.complete();
    });
    f.ready();
    await next;
    expect(f.workers).toHaveLength(2);
    expect(
      f.workers.every((worker) => worker.terminate.mock.calls.length === 1),
    ).toBe(true);
  });
  it.each(["scope", "session", "caller"] as const)(
    "invalidates pending delivery through %s and retains no late ready port",
    async (boundary) => {
      const f = setup(),
        caller = new AbortController(),
        entered = gate<void>(),
        release = gate<void>();
      let deliverySignal: AbortSignal | undefined;
      const running = f.capability.run(
        f.context,
        f.request(),
        key,
        async (_offer, _port, signal) => {
          deliverySignal = signal;
          entered.resolve();
          await release.promise;
        },
        { signal: caller.signal },
      );
      const rejected = expect(running).rejects.toMatchObject({
        code: boundary === "scope" ? "denied" : "cancelled",
      });
      f.ready();
      await entered.promise;
      if (boundary === "scope") {
        f.scopes[0]!.failure = platformError("denied");
        f.scopes[0]!.controller.abort();
      } else if (boundary === "session") f.scope.clear();
      else caller.abort();
      await rejected;
      expect(deliverySignal?.aborted).toBe(true);
      expect(f.workers[0]!.terminate).toHaveBeenCalledOnce();
      const late = f.ready();
      expect(late.close).toHaveBeenCalled();
      release.resolve();
    },
  );
  it.each([
    "job",
    "format",
    "profile",
    "duplicate",
    "premature",
    "sequence",
  ] as const)(
    "rejects corrupt %s notices before any delivery",
    async (mode) => {
      const f = setup(),
        deliver = vi.fn();
      const running = f.capability.run(f.context, f.request(), key, deliver);
      const rejected = expect(running).rejects.toEqual(
        platformError("recovery_invalid"),
      );
      const worker = f.workers[0]!,
        jobId = worker.command!.job.id;
      if (mode === "job") f.ready(0, { jobId: id(99) });
      else if (mode === "format") f.ready(0, { kind: "xlsx" });
      else if (mode === "profile")
        f.ready(0, { offer: { id: jobId, bytes: 1000, kind: "backup" } });
      else if (mode === "duplicate") {
        f.ready();
        f.ready();
      } else if (mode === "premature") f.complete();
      else
        worker.observer.message({ jobId, state: "progress", sequence: 2 }, []);
      await rejected;
      expect(deliver).not.toHaveBeenCalled();
      expect(worker.terminate).toHaveBeenCalledOnce();
    },
  );
  it("preserves known Worker errors and sanitizes native crashes", async () => {
    for (const crash of [false, true]) {
      const f = setup();
      const running = f.capability.run(f.context, f.request(), key, vi.fn());
      const rejected = expect(running).rejects.toEqual(
        platformError(crash ? "recovery_failed" : "recovery_memory"),
      );
      const worker = f.workers[0]!;
      if (crash) worker.observer.error();
      else
        worker.observer.message(
          {
            jobId: worker.command!.job.id,
            state: "failed",
            error: platformError("recovery_memory"),
          },
          [],
        );
      await rejected;
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });
  it("bounds stalled registration and ignores its late settlement", async () => {
    vi.useFakeTimers();
    const f = setup(),
      entered = gate<void>(),
      release = gate<void>();
    const running = f.capability.run(f.context, f.request(), key, async () => {
      entered.resolve();
      await release.promise;
    });
    const rejected = expect(running).rejects.toMatchObject({
      code: "retry_later",
    });
    f.ready();
    await entered.promise;
    await vi.advanceTimersByTimeAsync(10001);
    await rejected;
    release.resolve();
    expect(f.workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("renews an idle bound only for sequential progress and terminates an unresponsive peer", async () => {
    vi.useFakeTimers();
    const f = setup(false);
    const running = f.capability.run(f.context, f.request(), key, vi.fn());
    const rejected = expect(running).rejects.toMatchObject({
      code: "retry_later",
    });
    const worker = f.workers[0]!;
    for (let sequence = 1; sequence <= 3; sequence++) {
      await vi.advanceTimersByTimeAsync(60000);
      worker.observer.message(
        { jobId: worker.command!.job.id, state: "progress", sequence },
        [],
      );
      expect(worker.terminate).not.toHaveBeenCalled();
    }
    await vi.advanceTimersByTimeAsync(130001);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("releases scope after rejected authorization and a throwing registration callback", async () => {
    const f = setup();
    f.captureRead.mockImplementationOnce(() => {
      throw platformError("denied");
    });
    await expect(
      f.capability.run(f.context, f.request(), key, vi.fn()),
    ).rejects.toMatchObject({ code: "denied" });
    const running = f.capability.run(f.context, f.request(), key, async () => {
      throw new Error("Synthetic private callback detail");
    });
    const rejected = expect(running).rejects.toEqual(
      platformError("recovery_failed"),
    );
    f.ready();
    await rejected;
    expect(f.workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
  });
});
