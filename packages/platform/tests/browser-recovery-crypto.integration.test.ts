import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdapterScope } from "../src/adapter-scope.js";
import {
  createBrowserRecoveryCrypto,
  type RecoveryWorkerPort,
} from "../src/browser-recovery-crypto.js";
import { readyBootstrap } from "./bootstrap-fixture.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const request = {
  requestId: id,
  operation: "prepare",
  input: {
    passphrase: "synthetic creek maple moon lantern",
    confirmation: "synthetic creek maple moon lantern",
    independentRecoveryConfirmed: true,
  },
};
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(header + "x".repeat(107)),
  identitySha256: "a".repeat(64),
};
const prepared = { requestId: id, state: "prepared", material };
const failed = { requestId: id, state: "failed", code: "recovery_failed" };
afterEach(() => vi.useRealTimers());

function fixture() {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "hosted" });
  const session = scope.bind(connection, readyBootstrap());
  const workers: Array<{
    observer: Parameters<RecoveryWorkerPort["listen"]>[0];
    post: ReturnType<typeof vi.fn<RecoveryWorkerPort["post"]>>;
    stop: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  }> = [];
  const createWorker = vi.fn<() => RecoveryWorkerPort>(() => {
    const post = vi.fn<RecoveryWorkerPort["post"]>();
    const stop = vi.fn();
    const terminate = vi.fn();
    return {
      post,
      terminate,
      listen(observer) {
        workers.push({ observer, post, stop, terminate });
        return stop;
      },
    };
  });
  const capability = createBrowserRecoveryCrypto({
    connection,
    scope,
    createWorker,
  });
  function current() {
    const worker = workers.at(-1);
    if (!worker) throw new Error("Expected synthetic Worker");
    return worker;
  }
  return { scope, session, capability, createWorker, current };
}

describe("scoped browser recovery Worker lifecycle", () => {
  it("admits one operation, accepts only its correlated result and releases every resource", async () => {
    const f = fixture();
    const pending = f.capability.execute(f.session, request);
    const worker = f.current();
    expect(worker.post).toHaveBeenCalledWith(request);
    await expect(
      f.capability.execute(f.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.createWorker).toHaveBeenCalledOnce();
    worker.observer.message(prepared);
    expect(await pending).toEqual(prepared);
    expect(worker.stop).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    // A completed/terminated Worker cannot settle the next operation.
    const next = f.capability.execute(f.session, {
      ...request,
      requestId: other,
    });
    worker.observer.message(prepared);
    f.current().observer.message({ ...failed, requestId: other });
    expect(await next).toEqual({ ...failed, requestId: other });
  });

  it("terminates derivation on caller cancellation and permits an explicit retry", async () => {
    const f = fixture();
    const cancellation = new AbortController();
    const pending = f.capability.execute(f.session, request, {
      signal: cancellation.signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      code: "cancelled",
    });
    cancellation.abort();
    await rejected;
    expect(f.current().terminate).toHaveBeenCalledOnce();
    const retry = f.capability.execute(f.session, request);
    f.current().observer.message(prepared);
    expect(await retry).toEqual(prepared);
  });

  it("rejects group changes during derivation and invalidation immediately after delivery", async () => {
    for (const deliverFirst of [false, true]) {
      const f = fixture();
      const pending = f.capability.execute(f.session, request);
      const rejected = expect(pending).rejects.toMatchObject({
        code: "cancelled",
      });
      if (deliverFirst) f.current().observer.message(prepared);
      f.scope.select({ connectionId: other, mode: "hosted" });
      await rejected;
      expect(f.current().stop).toHaveBeenCalledOnce();
      expect(f.current().terminate).toHaveBeenCalledOnce();
      await expect(
        f.capability.execute(f.session, request),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(f.createWorker).toHaveBeenCalledOnce();
    }
  });

  it("does not create a Worker for invalid requests, another user or cancelled input", async () => {
    const f = fixture();
    const cancellation = new AbortController();
    cancellation.abort();
    await expect(
      f.capability.execute(f.session, { ...request, passphrase: "unexpected" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      f.capability.execute({ ...f.session, userId: other }, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      f.capability.execute(f.session, request, { signal: cancellation.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.createWorker).not.toHaveBeenCalled();
  });

  it("sanitizes invalid replies, mismatched operations and Worker errors", async () => {
    const invalid = [
      null,
      { ...prepared, requestId: other },
      { ...prepared, passphrase: "private" },
      {
        requestId: id,
        state: "verified",
        keyId: id,
        recipient: material.recipient,
      },
    ];
    const f = fixture();
    for (const reply of invalid) {
      const pending = f.capability.execute(f.session, request);
      f.current().observer.message(reply);
      expect(await pending).toEqual(failed);
      expect(f.current().terminate).toHaveBeenCalledOnce();
    }
    const pending = f.capability.execute(f.session, request);
    f.current().observer.error();
    expect(await pending).toEqual(failed);
  });

  it("bounds a lost Worker and releases its expensive-operation slot", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = f.capability.execute(f.session, request);
    await vi.advanceTimersByTimeAsync(120000);
    expect(await pending).toEqual(failed);
    expect(f.current().terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    const retry = f.capability.execute(f.session, request);
    f.current().observer.message(prepared);
    await retry;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sanitizes creation/allocation failures and never posts after scope invalidation", async () => {
    const f = fixture();
    f.createWorker.mockImplementationOnce(() => {
      throw new RangeError("private allocation detail");
    });
    expect(await f.capability.execute(f.session, request)).toEqual({
      ...failed,
      code: "recovery_memory",
    });
    f.createWorker.mockImplementationOnce(() => {
      throw new Error("private worker detail");
    });
    expect(await f.capability.execute(f.session, request)).toEqual(failed);
    const terminate = vi.fn();
    const post = vi.fn();
    const stop = vi.fn();
    f.createWorker.mockImplementationOnce(() => {
      f.scope.clear();
      return { post, terminate, listen: () => stop };
    });
    await expect(
      f.capability.execute(f.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(post).not.toHaveBeenCalled();
    expect(terminate).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
  });
});
