import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import type { BackupDownloadLeaseResult } from "@essential-budget/core/backup-download-lease";
import { createAdapterScope } from "../src/adapter-scope.js";
import {
  createBackupDownloadSession,
  type HeldBackupDownload,
} from "../src/backup-download-session.js";
import type { BackupDownloadLeaseCapability } from "../src/capability-contracts.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const ready = {
  state: "download-ready" as const,
  requestId: id,
  downloadId: other,
  budgetId: id,
  generationId: other,
  capturedAt: "2026-11-01T12:00:00.000Z",
  expiresAt: "2026-11-01T12:02:00.000Z",
  rowCount: 3,
  byteCount: 300,
  imageCount: 1,
  material: {
    format: "essential-budget-recovery-key-v1" as const,
    keyId: id,
    recipient: "age1" + "q".repeat(58),
    encryptedIdentity: btoa(header + "x".repeat(107)),
    identitySha256: "a".repeat(64),
  },
  root: { id, ciphertextBytes: 512, ciphertextSha256: "b".repeat(64) },
};
const begin = {
  operation: "begin",
  requestId: id,
  budgetId: id,
  generationId: other,
};
const ended = {
  state: "download-ended" as const,
  requestId: id,
  downloadId: other,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(mode: "hosted" | "local" = "hosted") {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  vi.setSystemTime(new Date("2026-11-01T12:01:00.000Z"));
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id, mode });
  const session = scope.bind(connection, {
    state: "ready",
    mode,
    instanceId: id,
    user: { id, email: null },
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
  const lease = vi.fn<BackupDownloadLeaseCapability["lease"]>(
    async (...[, request]) =>
      request.operation === "release"
        ? ended
        : { ...ready, expiresAt: new Date(Date.now() + 120000).toISOString() },
  );
  const coordinator = createBackupDownloadSession({
    connection,
    scope,
    leases: { lease },
  });
  return { scope, connection, session, lease, coordinator };
}
afterEach(() => vi.useRealTimers());
describe("automatic scoped backup download holds", () => {
  it("renews an exact begin replay before export, repeatedly renews long work and confirms release", async () => {
    const h = setup(),
      work = deferred<string>();
    h.lease.mockResolvedValueOnce(ready);
    const callback = vi.fn(async (held: HeldBackupDownload) => {
      expect(h.lease.mock.calls.map((call) => call[1].operation)).toEqual([
        "begin",
        "renew",
      ]);
      expect(Object.isFrozen(held.lease.material)).toBe(true);
      held.assertActive();
      return work.promise;
    });
    const result = h.coordinator.run(h.session, begin, callback);
    await vi.advanceTimersByTimeAsync(90001);
    expect(
      h.lease.mock.calls.filter((call) => call[1].operation === "renew"),
    ).toHaveLength(3);
    work.resolve("archive");
    await expect(result).resolves.toEqual({
      value: "archive",
      release: "confirmed",
    });
    expect(h.lease.mock.calls.at(-1)?.[1]).toEqual({
      operation: "release",
      downloadId: other,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stops export on unknown renewal and bounds a stalled RPC before fresh cleanup", async () => {
    const h = setup(),
      never = new Promise<BackupDownloadLeaseResult>(() => {});
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockReturnValueOnce(never);
    let signal: AbortSignal | undefined;
    const result = h.coordinator.run(h.session, begin, async (held) => {
      signal = held.signal;
      return new Promise<void>(() => {});
    });
    const rejected = expect(result).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.advanceTimersByTimeAsync(55001);
    await rejected;
    expect(signal?.aborted).toBe(true);
    expect(h.lease.mock.calls.at(-1)?.[2]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("preserves begin identity when its dispatched result is unknown and never invents a hold to release", async () => {
    const h = setup();
    h.lease.mockReturnValueOnce(new Promise(() => {}));
    const callback = vi.fn(async () => "unused");
    const result = h.coordinator.run(h.session, begin, callback);
    const rejected = expect(result).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    await vi.advanceTimersByTimeAsync(10001);
    await rejected;
    expect(callback).not.toHaveBeenCalled();
    expect(h.lease).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels active work and attempts cleanup with a new signal", async () => {
    const h = setup(),
      caller = new AbortController();
    let cleanupWasFresh = false;
    h.lease.mockImplementation(async (...[, request, options]) => {
      if (request.operation === "release") {
        cleanupWasFresh = options?.signal?.aborted === false;
        return ended;
      }
      return ready;
    });
    const result = h.coordinator.run(
      h.session,
      begin,
      async () => new Promise<void>(() => {}),
      { signal: caller.signal },
    );
    const rejected = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.advanceTimersByTimeAsync(1);
    caller.abort();
    await rejected;
    expect(cleanupWasFresh).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("preserves callback failure when release is uncertain and admits the next export", async () => {
    const h = setup(),
      failure = new Error("synthetic archive failure");
    h.lease.mockImplementation(async (...[, request]) => {
      if (request.operation === "release")
        throw platformError("transport_outcome_unknown");
      return ready;
    });
    await expect(
      h.coordinator.run(h.session, begin, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    await expect(
      h.coordinator.run(h.session, begin, async () => "archive"),
    ).resolves.toEqual({ value: "archive", release: "unconfirmed" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects changed captured metadata before the callback and releases the known hold", async () => {
    const h = setup();
    h.lease.mockResolvedValueOnce(ready).mockResolvedValueOnce({
      ...ready,
      root: { ...ready.root, ciphertextSha256: "c".repeat(64) },
    });
    const callback = vi.fn(async () => "unused");
    await expect(
      h.coordinator.run(h.session, begin, callback),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    expect(callback).not.toHaveBeenCalled();
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates active work on sign-out without sending cleanup under another identity", async () => {
    const h = setup();
    let signal: AbortSignal | undefined;
    const result = h.coordinator.run(h.session, begin, async (held) => {
      signal = held.signal;
      return new Promise<void>(() => {});
    });
    const rejected = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.advanceTimersByTimeAsync(1);
    h.scope.clear();
    await rejected;
    expect(signal?.aborted).toBe(true);
    expect(h.lease.mock.calls.map((call) => call[1].operation)).toEqual([
      "begin",
      "renew",
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("checks the deadline again at completion when timers were delayed by suspension", async () => {
    const h = setup(),
      work = deferred<string>();
    const result = h.coordinator.run(
      h.session,
      begin,
      async () => work.promise,
    );
    const rejected = expect(result).rejects.toMatchObject({
      code: "file_unavailable",
    });
    await vi.advanceTimersByTimeAsync(1);
    vi.setSystemTime(new Date("2026-11-01T12:05:00.000Z"));
    work.resolve("stale archive");
    await rejected;
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps the export slot until cleanup settles and reports an unconfirmed release", async () => {
    const h = setup(),
      cleanup = deferred<BackupDownloadLeaseResult>();
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockReturnValueOnce(cleanup.promise);
    const result = h.coordinator.run(h.session, begin, async () => "archive");
    await vi.advanceTimersByTimeAsync(1);
    await expect(
      h.coordinator.run(h.session, begin, async () => "unused"),
    ).rejects.toMatchObject({ code: "retry_later" });
    cleanup.resolve({ state: "download-unavailable" });
    await expect(result).resolves.toEqual({
      value: "archive",
      release: "unconfirmed",
    });
    await expect(
      h.coordinator.run(h.session, begin, async () => "next"),
    ).resolves.toEqual({ value: "next", release: "confirmed" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("refuses invalid, native and pre-cancelled work before dispatch", async () => {
    const h = setup(),
      callback = vi.fn(async () => "unused"),
      caller = new AbortController();
    caller.abort();
    for (const request of [null, { operation: "inspect", downloadId: other }])
      await expect(
        h.coordinator.run(h.session, request, callback),
      ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.coordinator.run(h.session, begin, callback, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.lease).not.toHaveBeenCalled();
    const native = setup("local");
    await expect(
      native.coordinator.run(native.session, begin, callback),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(native.lease).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses unavailable or ended begin requests without calling export", async () => {
    const h = setup(),
      callback = vi.fn(async () => "unused");
    for (const reply of [{ state: "download-unavailable" } as const, ended]) {
      h.lease.mockResolvedValueOnce(reply);
      await expect(
        h.coordinator.run(h.session, begin, callback),
      ).rejects.toMatchObject({ code: "file_unavailable" });
    }
    expect(callback).not.toHaveBeenCalled();
    expect(
      h.lease.mock.calls.every((call) => call[1].operation === "begin"),
    ).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stops on a wall-clock rollback and retains the original cancellation outcome", async () => {
    const h = setup(),
      work = deferred<string>();
    let active: (() => void) | undefined;
    const result = h.coordinator.run(h.session, begin, async (held) => {
      active = held.assertActive;
      return work.promise;
    });
    const rejected = expect(result).rejects.toMatchObject({
      code: "file_unavailable",
    });
    await vi.advanceTimersByTimeAsync(1);
    vi.setSystemTime(new Date("2026-11-01T11:59:59.000Z"));
    expect(active).toBeDefined();
    expect(() => active?.()).toThrow();
    work.resolve("stale");
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds a stalled cleanup and does not report it as confirmed", async () => {
    const h = setup();
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockReturnValueOnce(new Promise(() => {}));
    const result = h.coordinator.run(h.session, begin, async () => "archive");
    await vi.advanceTimersByTimeAsync(10001);
    await expect(result).resolves.toEqual({
      value: "archive",
      release: "unconfirmed",
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start export when initial renewal reports an ended or unavailable hold", async () => {
    const h = setup(),
      callback = vi.fn(async () => "unused");
    for (const reply of [ended, { state: "download-unavailable" } as const]) {
      h.lease.mockResolvedValueOnce(ready).mockResolvedValueOnce(reply);
      await expect(
        h.coordinator.run(h.session, begin, callback),
      ).rejects.toMatchObject({ code: "file_unavailable" });
      expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    }
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("retains uncertain begin identity after cancellation and observes its late response", async () => {
    const h = setup(),
      caller = new AbortController(),
      pending = deferred<BackupDownloadLeaseResult>();
    h.lease.mockReturnValueOnce(pending.promise);
    const callback = vi.fn(async () => "unused");
    const result = h.coordinator.run(h.session, begin, callback, {
      signal: caller.signal,
    });
    const rejected = expect(result).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    caller.abort();
    await rejected;
    pending.resolve(ready);
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).not.toHaveBeenCalled();
    expect(h.lease).toHaveBeenCalledTimes(1);
    await expect(
      h.coordinator.run(h.session, begin, async () => "next"),
    ).resolves.toEqual({ value: "next", release: "confirmed" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cannot revive a cancelled export when a periodic renewal settles late", async () => {
    const h = setup(),
      caller = new AbortController(),
      pending = deferred<BackupDownloadLeaseResult>();
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockReturnValueOnce(pending.promise);
    const result = h.coordinator.run(
      h.session,
      begin,
      async () => new Promise<void>(() => {}),
      { signal: caller.signal },
    );
    const rejected = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.advanceTimersByTimeAsync(45001);
    caller.abort();
    await rejected;
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    pending.resolve({ ...ready, expiresAt: "2026-11-01T12:05:00.000Z" });
    await vi.advanceTimersByTimeAsync(180000);
    expect(h.lease).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("measures the hold window from request start including network delay", async () => {
    const h = setup(),
      renewal = deferred<BackupDownloadLeaseResult>(),
      work = deferred<string>();
    h.lease.mockResolvedValueOnce(ready).mockReturnValueOnce(renewal.promise);
    const callback = vi.fn(async () => work.promise);
    const result = h.coordinator.run(h.session, begin, callback);
    const rejected = expect(result).rejects.toMatchObject({
      code: "file_unavailable",
    });
    await vi.advanceTimersByTimeAsync(9000);
    expect(callback).not.toHaveBeenCalled();
    renewal.resolve(ready);
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);
    // Resume at request start + 119 seconds without running suspended timers.
    vi.setSystemTime(new Date("2026-11-01T12:02:59.000Z"));
    work.resolve("expired");
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates a definite denied renewal and still attempts release", async () => {
    const h = setup();
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockRejectedValueOnce(platformError("denied"));
    const result = h.coordinator.run(
      h.session,
      begin,
      async () => new Promise<void>(() => {}),
    );
    const rejected = expect(result).rejects.toMatchObject({ code: "denied" });
    await vi.advanceTimersByTimeAsync(45001);
    await rejected;
    expect(h.lease.mock.calls.at(-1)?.[1].operation).toBe("release");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not confirm a release reply for a different original request", async () => {
    const h = setup();
    h.lease
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce({ ...ended, requestId: other });
    await expect(
      h.coordinator.run(h.session, begin, async () => "archive"),
    ).resolves.toEqual({ value: "archive", release: "unconfirmed" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
