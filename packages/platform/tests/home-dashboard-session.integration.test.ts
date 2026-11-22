import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createHomeDashboardSession } from "../src/home-dashboard-session.js";
import { createReadBatches } from "../src/read-batches.js";
import type { ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  homeAdapter,
  homeFixture,
  homeId,
  homeRequest,
} from "./home-dashboard-fixture.js";
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(
  readBatches?: ReadBatches,
  identities?: { connectionId: string; userId: string },
) {
  const f = homeAdapter(async () => homeFixture(), "hosted", identities),
    lifetime = new AbortController();
  const owner = createHomeDashboardSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    ...(readBatches ? { readBatches } : {}),
  });
  cleanups.push(() => {
    owner.dispose();
    f.scope.clear();
  });
  return { ...f, lifetime, owner };
}
it("deduplicates a read and publishes one immutable summary for all Home cards", async () => {
  const f = setup(),
    wait = deferredAuth<unknown>(),
    listener = vi.fn();
  f.transport.execute.mockImplementation(async () => wait.promise);
  const unsubscribe = f.owner.subscribe(listener);
  expect(f.owner.getSnapshot()).toEqual({
    status: "idle",
    summary: null,
    error: null,
  });
  const promise = f.owner.refresh();
  expect(f.owner.refresh()).toBe(promise);
  expect(f.owner.getSnapshot()).toEqual({
    status: "loading",
    summary: null,
    error: null,
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
    context: f.context,
    request: homeRequest,
  });
  wait.resolve(homeFixture());
  const result = await promise;
  expect(f.owner.getSnapshot()).toEqual({
    status: "ready",
    summary: result,
    error: null,
  });
  expect(listener).toHaveBeenCalledTimes(2);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.recentReceipts[0])).toBe(true);
  expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  unsubscribe();
  f.owner.close();
  expect(listener).toHaveBeenCalledTimes(2);
});
it("distinguishes a valid empty summary from loading and failure", async () => {
  const f = setup(),
    empty = {
      recentReceipts: [],
      recentShoppingLists: [],
      recentRecipes: [],
      themes: [],
      iconSets: [],
    };
  f.transport.execute.mockResolvedValue(empty);
  await f.owner.refresh();
  expect(f.owner.getSnapshot()).toEqual({
    status: "ready",
    summary: empty,
    error: null,
  });
  f.transport.execute.mockRejectedValue(
    new Error("Synthetic private diagnostic"),
  );
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    summary: null,
    error: { code: "retry_later" },
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "Synthetic private diagnostic",
  );
  expect(f.transport.execute).toHaveBeenCalledTimes(2);
  f.transport.execute.mockResolvedValue(homeFixture());
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "clears prior private data on %s and requires an explicit retry",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.transport.execute.mockRejectedValue(platformError(code));
    await expect(f.owner.refresh()).rejects.toMatchObject({ code });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      summary: null,
      error: { code },
    });
    expect(f.transport.execute).toHaveBeenCalledTimes(2);
    f.transport.execute.mockResolvedValue(homeFixture());
    await f.owner.refresh();
    expect(f.owner.getSnapshot().status).toBe("ready");
  },
);
it.each(["close", "dispose", "lifetime", "invalidate"] as const)(
  "rejects a late summary after %s and removes displayed data immediately",
  async (kind) => {
    const f = setup(),
      wait = deferredAuth<unknown>();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async () => wait.promise);
    const outcome = expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.owner.getSnapshot().summary).toBeNull();
    await vi.waitFor(() =>
      expect(f.transport.execute).toHaveBeenCalledTimes(2),
    );
    if (kind === "close") f.owner.close();
    else if (kind === "dispose") f.owner.dispose();
    else if (kind === "lifetime") f.lifetime.abort();
    else f.owner.invalidate(platformError("denied"));
    await outcome;
    const expected =
      kind === "close" ? "idle" : kind === "invalidate" ? "denied" : "closed";
    expect(f.owner.getSnapshot()).toMatchObject({
      status: expected,
      summary: null,
    });
    wait.resolve(homeFixture());
    await Promise.resolve();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: expected,
      summary: null,
    });
    expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
  },
);
it("reopens after cancellation without an old response replacing newer data", async () => {
  const f = setup(),
    wait = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => wait.promise);
  const first = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  f.owner.close();
  const current = homeFixture();
  current.themes[0]!.name = "Synthetic newer";
  f.transport.execute.mockResolvedValue(current);
  const next = f.owner.refresh();
  await first;
  await next;
  wait.resolve(homeFixture());
  await Promise.resolve();
  expect(f.owner.getSnapshot().summary?.themes[0]?.name).toBe(
    "Synthetic newer",
  );
});
it("isolates identical data IDs in separate connection/user owners", async () => {
  const a = setup(),
    b = setup(undefined, { connectionId: homeId(30), userId: homeId(31) });
  await Promise.all([a.owner.refresh(), b.owner.refresh()]);
  expect(a.owner.getSnapshot().summary).not.toBe(b.owner.getSnapshot().summary);
  a.lifetime.abort();
  expect(a.owner.getSnapshot().summary).toBeNull();
  expect(b.owner.getSnapshot().summary).toEqual(homeFixture());
});
it("honors an already-aborted lifetime and never starts transport work", async () => {
  const f = setup(),
    lifetime = new AbortController();
  lifetime.abort();
  const owner = createHomeDashboardSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
  });
  const listener = vi.fn(),
    unsubscribe = owner.subscribe(listener);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  owner.close();
  owner.invalidate(null);
  owner.dispose();
  unsubscribe();
  expect(owner.getSnapshot()).toEqual({
    status: "closed",
    summary: null,
    error: null,
  });
  expect(listener).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("rejects malformed configuration and detaches the chosen session and window", async () => {
  const f = setup();
  for (const request of [
    null,
    {},
    { recentLimit: 0 },
    { recentLimit: 1, userId: homeId(9) },
  ])
    expect(() =>
      createHomeDashboardSession({
        context: f.context,
        lifetime: f.lifetime.signal,
        data: f.data,
        request,
      }),
    ).toThrow();
  const context = { ...f.context },
    request = { recentLimit: 1 };
  const owner = createHomeDashboardSession({
    context,
    lifetime: f.lifetime.signal,
    data: f.data,
    request,
  });
  cleanups.push(owner.dispose);
  context.userId = homeId(99);
  request.recentLimit = 50;
  await owner.refresh();
  expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
    context: f.context,
    request: { recentLimit: 1 },
  });
});
it("rejects a valid-shaped injected response beyond the configured window", async () => {
  const f = setup(),
    summary = homeFixture();
  summary.recentRecipes.push({ ...summary.recentRecipes[0]!, id: homeId(99) });
  const readHomeDashboard = vi.fn(async () => summary);
  const owner = createHomeDashboardSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    data: { readHomeDashboard },
    request: { recentLimit: 1 },
  });
  cleanups.push(owner.dispose);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "retry_later" });
  expect(owner.getSnapshot()).toMatchObject({ status: "error", summary: null });
});
it("normalizes explicit invalidation without retaining stale data", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(new Error("Synthetic private failure"));
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    summary: null,
    error: { code: "retry_later" },
  });
});
it("does not acknowledge a read when a subscriber retires its lifetime during publication", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "ready") f.lifetime.abort();
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(f.owner.getSnapshot().status).toBe("closed");
});
it("cancels before dispatch when a loading subscriber closes the owner", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "loading") f.owner.close();
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(f.owner.getSnapshot().status).toBe("idle");
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("uses existing read admission and cancels a queued Home request without dispatch", async () => {
  const batches = createReadBatches(),
    blocker = deferredAuth<void>(),
    active = new AbortController();
  const held = batches.run(() => blocker.promise, active.signal);
  const f = setup(batches),
    outcome = expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
  await Promise.resolve();
  f.lifetime.abort();
  await outcome;
  expect(f.transport.execute).not.toHaveBeenCalled();
  blocker.resolve(undefined);
  await held;
});
it("exposes queue saturation as retryable failure and succeeds on explicit retry", async () => {
  const batches = createReadBatches(),
    blocker = deferredAuth<void>(),
    active = new AbortController();
  const held = batches.run(() => blocker.promise, active.signal);
  const queued = Array.from({ length: 6 }, () =>
    batches.run(async () => undefined, active.signal),
  );
  const f = setup(batches);
  try {
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      summary: null,
    });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    blocker.resolve(undefined);
    await Promise.all([held, ...queued]);
  }
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
