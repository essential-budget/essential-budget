import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import type { SessionContext, ChangeEnvelope } from "@essential-budget/core";
import type { SubscriptionCapability } from "../src/capability-contracts.js";
import { createCollectionConvergence } from "../src/collection-convergence.js";
import { deferredAuth } from "./browser-auth-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const context: SessionContext = {
  connectionId: id,
  instanceId: id,
  userId: id,
  generation: 1,
  mode: "hosted",
};
const scope = { kind: "personal" as const, id };
type Observer = Parameters<SubscriptionCapability["subscribe"]>[2];
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.useRealTimers();
});
function fixture() {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  const observers: Observer[] = [];
  const dispose = vi.fn(async () => {});
  const subscribe = vi.fn<SubscriptionCapability["subscribe"]>(
    async (_context, _request, observer) => {
      observers.push(observer);
      observer.reconcile("initial");
      return { dispose };
    },
  );
  const refresh = vi.fn(async () => 4);
  const invalidated = vi.fn();
  let foreground = () => {};
  const stopForeground = vi.fn();
  const loop = createCollectionConvergence({
    context,
    scope,
    revision: 4,
    lifetime: lifetime.signal,
    subscriptions: { subscribe },
    refresh,
    invalidated,
    foreground: (callback) => {
      foreground = callback;
      return stopForeground;
    },
  });
  cleanups.push(loop.dispose);
  return {
    loop,
    lifetime,
    observers,
    dispose,
    subscribe,
    refresh,
    invalidated,
    foreground: () => foreground(),
    stopForeground,
  };
}
function hint(revision = 5): ChangeEnvelope {
  return {
    protocolVersion: 1,
    scope,
    changes: [
      {
        entityKind: "budget",
        entityId: id,
        entityVersion: revision,
        scopeRevision: revision,
        operation: "invalidate",
        requestId: null,
      },
    ],
  };
}
describe("authorized collection convergence", () => {
  it("coalesces bursts, ignores another scope, advances only after a read and repairs silent loss within the periodic bound", async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledOnce();
    expect(f.subscribe.mock.calls[0]?.[1]).toEqual({ scope, afterRevision: 4 });
    f.refresh.mockResolvedValue(5);
    for (let n = 0; n < 50; n += 1) f.observers[0]!.change(hint());
    expect(f.loop.getSnapshot().revision).toBe(4);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledTimes(2);
    expect(f.loop.getSnapshot().revision).toBe(5);
    f.observers[0]!.change({ ...hint(6), scope: { ...scope, kind: "budget" } });
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledTimes(2);
    // No event arrives for revision 6 while the socket remains connected.
    f.refresh.mockResolvedValue(6);
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.refresh).toHaveBeenCalledTimes(3);
    expect(f.loop.getSnapshot()).toMatchObject({
      connection: "connected",
      revision: 6,
    });
  });
  it("serializes reads and preserves hints arriving during a fetch, including reconnect and unknown protocol", async () => {
    const f = fixture();
    const delayed = deferredAuth<number>();
    f.refresh.mockReturnValueOnce(delayed.promise);
    await vi.advanceTimersByTimeAsync(100);
    f.observers[0]!.change(hint(8));
    f.observers[0]!.reconcile("unknown-protocol");
    f.observers[0]!.reconcile("reconnect");
    await vi.advanceTimersByTimeAsync(200);
    expect(f.refresh).toHaveBeenCalledOnce();
    expect(f.loop.getSnapshot().revision).toBe(4);
    f.refresh.mockResolvedValue(8);
    delayed.resolve(5);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledTimes(2);
    expect(f.loop.getSnapshot().revision).toBe(8);
    f.foreground();
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledTimes(3);
  });
  it("bounds immediate read failures and keeps an explicit retry plus periodic recovery", async () => {
    const f = fixture();
    f.refresh.mockRejectedValue(new Error("private diagnostics"));
    await vi.advanceTimersByTimeAsync(20000);
    expect(f.refresh).toHaveBeenCalledTimes(4);
    expect(f.loop.getSnapshot().error).toEqual(platformError("retry_later"));
    f.refresh.mockResolvedValue(7);
    f.loop.retry();
    await vi.advanceTimersByTimeAsync(100);
    expect(f.refresh).toHaveBeenCalledTimes(5);
    expect(f.loop.getSnapshot()).toMatchObject({ revision: 7, error: null });
  });
  it("bounds socket retries while keeping authorized polling available, then accepts an explicit retry", async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(100);
    f.subscribe.mockRejectedValue(platformError("retry_later"));
    f.observers[0]!.error(platformError("retry_later"));
    await vi.advanceTimersByTimeAsync(20000);
    expect(f.subscribe).toHaveBeenCalledTimes(3);
    expect(f.dispose).toHaveBeenCalledOnce();
    expect(f.loop.getSnapshot().connection).toBe("unavailable");
    f.refresh.mockResolvedValue(8);
    await vi.advanceTimersByTimeAsync(10000);
    expect(f.loop.getSnapshot().revision).toBe(8);
    f.subscribe.mockResolvedValue({ dispose: f.dispose });
    f.loop.retry();
    await vi.advanceTimersByTimeAsync(100);
    expect(f.subscribe).toHaveBeenCalledTimes(4);
    expect(f.loop.getSnapshot().connection).toBe("connected");
  });
  it.each(["unauthenticated", "membership_required", "denied"] as const)(
    "invalidates state on %s and removes all timers and foreground listeners",
    async (code) => {
      const f = fixture();
      f.refresh.mockRejectedValue(platformError(code));
      await vi.advanceTimersByTimeAsync(100);
      expect(f.invalidated).toHaveBeenCalledWith(platformError(code));
      expect(f.dispose).toHaveBeenCalledOnce();
      expect(f.stopForeground).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(60000);
      f.foreground();
      f.loop.retry();
      expect(f.refresh).toHaveBeenCalledOnce();
    },
  );
  it("releases a subscription that resolves after cancellation and never joins an already cancelled lifetime", async () => {
    vi.useFakeTimers();
    const delayed = deferredAuth<{ dispose(): Promise<void> }>();
    const lifetime = new AbortController();
    const dispose = vi.fn(async () => {});
    const subscribe = vi.fn<SubscriptionCapability["subscribe"]>(
      () => delayed.promise,
    );
    const refresh = vi.fn(async () => 5);
    const loop = createCollectionConvergence({
      context,
      scope,
      revision: 4,
      lifetime: lifetime.signal,
      subscriptions: { subscribe },
      refresh,
      invalidated: vi.fn(),
    });
    cleanups.push(loop.dispose);
    lifetime.abort();
    delayed.resolve({ dispose });
    await vi.advanceTimersByTimeAsync(60000);
    expect(dispose).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    const ended = createCollectionConvergence({
      context,
      scope,
      revision: 4,
      lifetime: lifetime.signal,
      subscriptions: { subscribe },
      refresh,
      invalidated: vi.fn(),
    });
    ended.dispose();
    expect(subscribe).toHaveBeenCalledOnce();
  });
  it("disposes late subscriptions and reads without advancing an ended account", async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(100);
    const delayed = deferredAuth<number>();
    f.refresh.mockReturnValue(delayed.promise);
    f.observers[0]!.change(hint());
    await vi.advanceTimersByTimeAsync(100);
    const notify = vi.fn();
    const stop = f.loop.subscribe(notify);
    f.lifetime.abort();
    delayed.resolve(9);
    f.observers[0]!.change(hint(9));
    f.observers[0]!.reconcile("reconnect");
    f.observers[0]!.error(platformError("retry_later"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.loop.getSnapshot().revision).toBe(4);
    expect(notify).not.toHaveBeenCalled();
    expect(f.refresh).toHaveBeenCalledTimes(2);
    stop();
    f.loop.subscribe(notify)();
  });
});
