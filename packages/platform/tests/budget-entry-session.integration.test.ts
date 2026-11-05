import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { expect, it, vi } from "vitest";
import {
  budgetContentsRequestSchema,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetEntrySession } from "../src/budget-entry-session.js";
import { deferredAuth } from "./browser-auth-fixture.js";
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
const context: SessionContext = {
  connectionId: a,
  instanceId: a,
  userId: a,
  generation: 1,
  mode: "hosted",
};
const contents = (budgetId = a, scopeRevision = 1) => ({
  budgetId,
  permission: "view" as const,
  scopeRevision,
  items: [],
});
const methods = ["listAccounts", "listCategories", "listFlows"] as const;
function fixture() {
  const lifetime = new AbortController();
  const read = async (
    _context: SessionContext,
    request: unknown,
    options?: { signal?: AbortSignal },
  ) => {
    options?.signal?.throwIfAborted();
    const { budgetId } = request as { budgetId: string };
    return contents(budgetId);
  };
  const data = {
    listAccounts: vi.fn(read),
    listCategories: vi.fn(read),
    listFlows: vi.fn(read),
  };
  const session = createBudgetEntrySession({
    context,
    lifetime: lifetime.signal,
    data,
  });
  return { session, lifetime, data };
}
it("starts all scoped reads together, coalesces the same opening and publishes only a complete snapshot", async () => {
  const f = fixture(),
    waits = methods.map(() => deferredAuth<ReturnType<typeof contents>>());
  methods.forEach((method, index) =>
    f.data[method].mockImplementation(() => waits[index]!.promise),
  );
  expect(f.session.getSnapshot().status).toBe("idle");
  const pending = f.session.open(a);
  expect(f.session.open(a)).toBe(pending);
  for (const method of methods) {
    expect(f.data[method]).toHaveBeenCalledTimes(1);
    expect(f.data[method].mock.calls[0]?.slice(0, 2)).toEqual([
      context,
      { budgetId: a },
    ]);
  }
  waits[2]!.resolve(contents());
  waits[0]!.resolve(contents());
  await Promise.resolve();
  expect(f.session.getSnapshot()).toMatchObject({
    status: "loading",
    entry: null,
  });
  waits[1]!.resolve(contents());
  await expect(pending).resolves.toMatchObject({
    budgetId: a,
    destination: "accounts",
  });
  expect(f.session.getSnapshot().status).toBe("ready");
  f.session.dispose();
});
it("switches budgets immediately and ignores late reads that do not honor cancellation", async () => {
  const f = fixture(),
    old = deferredAuth<ReturnType<typeof contents>>();
  for (const method of methods)
    f.data[method].mockImplementation(async (_context, request) =>
      (request as { budgetId: string }).budgetId === a
        ? old.promise
        : contents(b),
    );
  const first = expect(f.session.open(a)).rejects.toMatchObject({
    code: "cancelled",
  });
  const signals = methods.map(
    (method) => f.data[method].mock.calls[0]?.[2]?.signal,
  );
  const next = f.session.open(b);
  expect(f.session.getSnapshot()).toMatchObject({
    budgetId: b,
    status: "loading",
    entry: null,
  });
  expect(signals.every((signal) => signal?.aborted)).toBe(true);
  await first;
  await next;
  old.resolve(contents());
  await Promise.resolve();
  expect(f.session.getSnapshot()).toMatchObject({
    budgetId: b,
    status: "ready",
    entry: { budgetId: b },
  });
  f.session.dispose();
});
it("bounds coherence retries and keeps mixed revisions out of setup decisions", async () => {
  const f = fixture();
  f.data.listCategories.mockResolvedValueOnce(contents(a, 2));
  await expect(f.session.open(a)).resolves.toMatchObject({ scopeRevision: 1 });
  for (const method of methods) expect(f.data[method]).toHaveBeenCalledTimes(2);
  f.data.listCategories.mockResolvedValue(contents(a, 2));
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  for (const method of methods) expect(f.data[method]).toHaveBeenCalledTimes(4);
  expect(f.session.getSnapshot()).toMatchObject({
    status: "error",
    entry: null,
    error: { code: "retry_later" },
  });
  f.session.dispose();
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "retry_later",
] as const)(
  "preserves %s, aborts sibling reads and permits an explicit retry",
  async (code) => {
    const f = fixture(),
      wait = deferredAuth<ReturnType<typeof contents>>();
    f.data.listAccounts.mockRejectedValueOnce(platformError(code));
    f.data.listCategories.mockImplementationOnce(() => wait.promise);
    f.data.listFlows.mockImplementationOnce(() => wait.promise);
    await expect(f.session.open(a)).rejects.toMatchObject({ code });
    expect(f.session.getSnapshot()).toMatchObject({
      status: code === "retry_later" ? "error" : "denied",
      entry: null,
      error: { code },
    });
    for (const method of methods)
      expect(f.data[method].mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
    await expect(f.session.refresh()).resolves.toMatchObject({ budgetId: a });
    wait.resolve(contents());
    f.session.dispose();
  },
);
it("sanitizes unknown failures without retaining a financial snapshot", async () => {
  const f = fixture();
  f.data.listAccounts.mockRejectedValueOnce(
    new Error("Synthetic private diagnostics"),
  );
  await expect(f.session.open(a)).rejects.toEqual(platformError("retry_later"));
  expect(f.session.getSnapshot().entry).toBeNull();
  f.session.dispose();
});
it("clears on close and lifetime disposal, including reentrant and already-aborted lifetimes", async () => {
  const f = fixture(),
    wait = deferredAuth<ReturnType<typeof contents>>();
  f.data.listAccounts.mockImplementationOnce(() => wait.promise);
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "invalid_input",
  });
  const first = expect(f.session.open(a)).rejects.toMatchObject({
    code: "cancelled",
  });
  f.session.close();
  await first;
  expect(f.session.getSnapshot()).toMatchObject({
    status: "idle",
    budgetId: null,
    entry: null,
  });
  await f.session.open(b);
  await expect(f.session.open("bad")).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(f.session.getSnapshot().budgetId).toBe(b);
  const listener = vi.fn();
  const unsubscribe = f.session.subscribe(listener);
  f.lifetime.abort();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(f.session.getSnapshot()).toMatchObject({
    status: "closed",
    entry: null,
    budgetId: null,
  });
  unsubscribe();
  f.session.close();
  f.session.dispose();
  await expect(f.session.open(a)).rejects.toMatchObject({ code: "cancelled" });
  const closed = createBudgetEntrySession({
    context,
    lifetime: f.lifetime.signal,
    data: f.data,
  });
  const stop = closed.subscribe(listener);
  stop();
  expect(closed.getSnapshot().status).toBe("closed");
  wait.resolve(contents());
});
it("fences synchronous switching or disposal during publication", async () => {
  const f = fixture();
  let next: Promise<unknown> | undefined;
  const stop = f.session.subscribe(() => {
    const state = f.session.getSnapshot();
    if (state.status === "loading" && state.budgetId === a)
      next = f.session.open(b);
    if (state.status === "ready" && state.budgetId === b) f.session.dispose();
  });
  await expect(f.session.open(a)).rejects.toMatchObject({ code: "cancelled" });
  await expect(next).rejects.toMatchObject({ code: "cancelled" });
  expect(f.session.getSnapshot().status).toBe("closed");
  for (const method of methods) expect(f.data[method]).toHaveBeenCalledTimes(1);
  stop();
});

it("allows an explicit reentrant retry after failure publication without reusing the failed promise", async () => {
  const f = fixture();
  f.data.listAccounts.mockRejectedValueOnce(platformError("retry_later"));
  let retry: Promise<unknown> | undefined;
  const stop = f.session.subscribe(() => {
    if (f.session.getSnapshot().status === "error") retry = f.session.refresh();
  });
  const first = f.session.open(a);
  await expect(first).rejects.toMatchObject({ code: "retry_later" });
  expect(retry).not.toBe(first);
  await expect(retry).resolves.toMatchObject({ budgetId: a });
  expect(f.session.getSnapshot().status).toBe("ready");
  stop();
  f.session.dispose();
});

it.each(["switch", "close"] as const)(
  "releases real adapter slots before replacement reads after %s",
  async (mode) => {
    const scope = createAdapterScope(),
      connection = scope.select({ connectionId: a, mode: "hosted" });
    const context = scope.bind(connection, readyBootstrap());
    const held = deferredAuth<ReturnType<typeof contents>>();
    const data = createDataAdapter({
      scope,
      connection,
      transport: {
        execute: async (call) => {
          call.dispatched();
          const { budgetId } = budgetContentsRequestSchema.parse(call.request);
          return budgetId === a ? held.promise : contents(b);
        },
      },
    });
    const entry = createBudgetEntrySession({
      context,
      lifetime: scope.captureSession(context).signal,
      data,
    });
    try {
      const first = expect(entry.open(a)).rejects.toMatchObject({
        code: "cancelled",
      });
      if (mode === "close") entry.close();
      await Promise.all([
        first,
        expect(entry.open(b)).resolves.toMatchObject({ budgetId: b }),
      ]);
      expect(entry.getSnapshot().status).toBe("ready");
    } finally {
      entry.dispose();
      scope.clear();
      held.resolve(contents());
    }
  },
);

it("invalidates a pending opening, preserves its target for explicit retry and fences late snapshots", async () => {
  const f = fixture();
  const held = deferredAuth<ReturnType<typeof contents>>();
  for (const method of methods)
    f.data[method].mockReturnValueOnce(held.promise);
  const opening = expect(f.session.open(a)).rejects.toMatchObject({
    code: "cancelled",
  });
  f.session.invalidate(platformError("denied"));
  expect(f.session.getSnapshot()).toMatchObject({
    status: "denied",
    budgetId: a,
    entry: null,
    error: { code: "denied" },
  });
  await opening;
  await f.session.refresh();
  held.resolve(contents(a, 9));
  await Promise.resolve();
  expect(f.session.getSnapshot()).toMatchObject({
    status: "ready",
    entry: { scopeRevision: 1 },
  });
  f.session.dispose();
});
it("sanitizes invalidation errors and leaves idle or closed lifetimes unchanged", async () => {
  const f = fixture();
  const idle = f.session.getSnapshot();
  f.session.invalidate(new Error("private detail"));
  expect(f.session.getSnapshot()).toBe(idle);
  await f.session.open(a);
  f.session.invalidate(new Error("private detail"));
  expect(f.session.getSnapshot()).toMatchObject({
    status: "error",
    budgetId: a,
    entry: null,
    error: { code: "retry_later" },
  });
  f.session.dispose();
  const closed = f.session.getSnapshot();
  f.session.invalidate(platformError("denied"));
  expect(f.session.getSnapshot()).toBe(closed);
});

it("cancels a pending admission barrier without waiting for its underlying effect", async () => {
  const f = fixture(),
    barrier = deferredAuth<void>();
  const entry = createBudgetEntrySession({
    context,
    lifetime: f.lifetime.signal,
    data: f.data,
    beforeRead: () => barrier.promise,
  });
  const opening = expect(entry.open(a)).rejects.toMatchObject({
    code: "cancelled",
  });
  entry.close();
  await opening;
  expect(f.data.listAccounts).not.toHaveBeenCalled();
  barrier.resolve(undefined);
  await Promise.resolve();
  expect(entry.getSnapshot().status).toBe("idle");
  entry.dispose();
  f.session.dispose();
});
it("turns admission-barrier failure into a bounded entry error before starting reads", async () => {
  const f = fixture();
  const entry = createBudgetEntrySession({
    context,
    lifetime: f.lifetime.signal,
    data: f.data,
    beforeRead: async () => {
      throw new Error("private cleanup detail");
    },
  });
  await expect(entry.open(a)).rejects.toMatchObject({ code: "retry_later" });
  expect(entry.getSnapshot()).toMatchObject({
    status: "error",
    budgetId: a,
    entry: null,
    error: { code: "retry_later" },
  });
  expect(f.data.listAccounts).not.toHaveBeenCalled();
  entry.dispose();
  f.session.dispose();
});
