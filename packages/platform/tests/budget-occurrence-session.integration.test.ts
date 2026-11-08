import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  budgetContentsRequestSchema,
  subscriptionRequestSchema,
  type BudgetOccurrences,
} from "@essential-budget/core";
import { changeReadResultSchema } from "@essential-budget/core/change-cursor";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetEntrySession } from "../src/budget-entry-session.js";
import { createBudgetOccurrenceSession } from "../src/budget-occurrence-session.js";
import type { DataAdapter } from "../src/data-adapter.js";
import type { SubscriptionCapability } from "../src/capability-contracts.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  budgetId,
  otherBudgetId,
  context,
  occurrenceSnapshot,
} from "./budget-occurrence-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.useRealTimers();
});
function fixture(available = true, readBatches?: ReadBatches) {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  const records = new Map([
    [budgetId, occurrenceSnapshot()],
    [otherBudgetId, occurrenceSnapshot(8, otherBudgetId)],
  ]);
  function complete(request: unknown) {
    const target = budgetContentsRequestSchema.parse(request).budgetId;
    const result = records.get(target);
    if (!result) throw platformError("denied");
    return result;
  }
  function contents(request: unknown) {
    const { budgetId, permission, scopeRevision } = complete(request);
    return { budgetId, permission, scopeRevision, items: [] };
  }
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(
      async (_context, request) => contents(request),
    ),
    listCategories: vi.fn<DataAdapter["listCategories"]>(
      async (_context, request) => contents(request),
    ),
    listFlows: vi.fn<DataAdapter["listFlows"]>(async (_context, request) =>
      contents(request),
    ),
    readBudgetOccurrences: vi.fn<DataAdapter["readBudgetOccurrences"]>(
      async (_context, request) => complete(request),
    ),
    readChanges: vi.fn<DataAdapter["readChanges"]>(async (_context, raw) => {
      const request = subscriptionRequestSchema.parse(raw);
      const snapshot = complete({ budgetId: request.scope.id });
      return {
        ...request,
        state: "changes",
        minimumRetainedRevision: 0,
        scopeRevision: snapshot.scopeRevision,
        changes: Array.from(
          { length: snapshot.scopeRevision - request.afterRevision },
          (_, index) => ({
            entityKind: "flow",
            entityId: snapshot.budgetId,
            entityVersion: index + 1,
            scopeRevision: request.afterRevision + index + 1,
            operation: "upsert",
            requestId: null,
          }),
        ),
      };
    }),
  };
  const entry = createBudgetEntrySession({
    context,
    lifetime: lifetime.signal,
    data,
  });
  const observers: Parameters<SubscriptionCapability["subscribe"]>[2][] = [];
  const stopped = vi.fn(async () => {});
  const subscribe = vi.fn<SubscriptionCapability["subscribe"]>(
    async (_context, _request, observer) => {
      if (!available) throw platformError("capability_unavailable");
      observers.push(observer);
      observer.reconcile("initial");
      return { dispose: stopped };
    },
  );
  const foreground = new Set<() => void>();
  const invalidated = vi.fn();
  const session = createBudgetOccurrenceSession({
    ...(readBatches ? { readBatches } : {}),
    context,
    lifetime: lifetime.signal,
    entry,
    data,
    invalidated,
    subscriptions: { subscribe },
    foreground(listener) {
      foreground.add(listener);
      return () => {
        foreground.delete(listener);
      };
    },
  });
  cleanups.push(() => {
    lifetime.abort();
    session.dispose();
    entry.dispose();
  });
  return {
    lifetime,
    records,
    data,
    entry,
    observers,
    stopped,
    subscribe,
    foreground,
    invalidated,
    session,
  };
}
describe("active occurrence snapshot lifetime", () => {
  it("coalesces manual refreshes behind another owned read batch", async () => {
    const batches = createReadBatches();
    const state = fixture(true, batches);
    await state.entry.open(budgetId);
    await vi.advanceTimersByTimeAsync(100);
    const collection = state.session.getSnapshot().collection!;
    const calls = state.data.readBudgetOccurrences.mock.calls.length;
    const gate = deferredAuth<void>();
    const held = batches.run(() => gate.promise, state.lifetime.signal);
    void held.catch(() => {});
    cleanups.push(() => gate.resolve());
    const refresh = collection.refresh();
    expect(collection.refresh()).toBe(refresh);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.data.readBudgetOccurrences).toHaveBeenCalledTimes(calls);
    gate.resolve();
    await held;
    await refresh;
    expect(state.data.readBudgetOccurrences).toHaveBeenCalledTimes(calls + 1);
    expect(collection.getSnapshot().status).toBe("ready");
  });
  it("cancels a queued manual refresh when its budget owner closes", async () => {
    const batches = createReadBatches();
    const state = fixture(true, batches);
    await state.entry.open(budgetId);
    await vi.advanceTimersByTimeAsync(100);
    const collection = state.session.getSnapshot().collection!;
    const calls = state.data.readBudgetOccurrences.mock.calls.length;
    const gate = deferredAuth<void>();
    const held = batches.run(() => gate.promise, state.lifetime.signal);
    void held.catch(() => {});
    cleanups.push(() => gate.resolve());
    const refresh = collection.refresh();
    const cancelled = expect(refresh).rejects.toMatchObject({
      code: "cancelled",
    });
    state.entry.close();
    await cancelled;
    await state.session.settled();
    gate.resolve();
    await held;
    expect(state.data.readBudgetOccurrences).toHaveBeenCalledTimes(calls);
    expect(collection.getSnapshot()).toMatchObject({
      closed: true,
      data: null,
    });
  });
  it("starts only for an authorized entry and loads through the existing convergence owner", async () => {
    const state = fixture();
    expect(state.session.getSnapshot()).toMatchObject({
      budgetId: null,
      collection: null,
      closed: false,
    });
    expect(state.data.readBudgetOccurrences).not.toHaveBeenCalled();
    await state.entry.open(budgetId);
    const active = state.session.getSnapshot().collection!;
    expect(active.getSnapshot()).toMatchObject({
      status: "loading",
      data: null,
      budgetId,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(active.getSnapshot()).toMatchObject({
      status: "ready",
      scopeRevision: 4,
      data: occurrenceSnapshot(),
      pending: [],
    });
    expect(state.data.readBudgetOccurrences).toHaveBeenCalledTimes(1);
    expect(state.subscribe).toHaveBeenCalledExactlyOnceWith(
      context,
      { scope: { kind: "budget", id: budgetId }, afterRevision: 4 },
      expect.any(Object),
      { signal: expect.any(AbortSignal) },
    );
  });
  it("replaces financial entry lifetimes without retaining previous occurrence data", async () => {
    const state = fixture();
    await state.entry.open(budgetId);
    await vi.advanceTimersByTimeAsync(100);
    const previous = state.session.getSnapshot().collection!;
    state.records.set(budgetId, occurrenceSnapshot(5));
    await state.entry.refresh();
    const current = state.session.getSnapshot().collection!;
    expect(current).not.toBe(previous);
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
    expect(current.getSnapshot()).toMatchObject({
      status: "loading",
      scopeRevision: 5,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(current.getSnapshot()).toMatchObject({
      status: "ready",
      data: occurrenceSnapshot(5),
    });
    expect(state.stopped).toHaveBeenCalledTimes(1);
    expect(state.foreground.size).toBe(1);
  });
  it("switches budgets while an old read ignores cancellation and fences its late result", async () => {
    const state = fixture();
    const gate = deferredAuth<BudgetOccurrences>();
    state.data.readBudgetOccurrences.mockImplementationOnce(() => gate.promise);
    await state.entry.open(budgetId);
    const previous = state.session.getSnapshot().collection!;
    await vi.advanceTimersByTimeAsync(100);
    const oldSignal =
      state.data.readBudgetOccurrences.mock.calls[0]![2]?.signal;
    await state.entry.open(otherBudgetId);
    await state.session.settled();
    expect(oldSignal?.aborted).toBe(true);
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
    await vi.advanceTimersByTimeAsync(100);
    const current = state.session.getSnapshot().collection!;
    expect(current.getSnapshot()).toMatchObject({
      budgetId: otherBudgetId,
      status: "ready",
      scopeRevision: 8,
    });
    gate.resolve(occurrenceSnapshot(9));
    await previous.settled();
    expect(current.getSnapshot().data?.budgetId).toBe(otherBudgetId);
    expect(previous.getSnapshot().data).toBeNull();
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "invalidates active inputs and disposes delivery after %s",
    async (code) => {
      const state = fixture();
      await state.entry.open(budgetId);
      await vi.advanceTimersByTimeAsync(100);
      const previous = state.session.getSnapshot().collection!;
      state.data.readBudgetOccurrences.mockRejectedValueOnce(
        platformError(code),
      );
      await expect(previous.refresh()).rejects.toEqual(platformError(code));
      expect(state.entry.getSnapshot()).toMatchObject({
        status: "denied",
        entry: null,
        error: platformError(code),
      });
      expect(state.session.getSnapshot().collection).toBeNull();
      expect(previous.getSnapshot()).toMatchObject({
        status: "closed",
        data: null,
      });
      expect(state.stopped).toHaveBeenCalledTimes(1);
      expect(state.invalidated).toHaveBeenCalledTimes(
        code === "denied" ? 0 : 1,
      );
      expect(state.foreground.size).toBe(0);
    },
  );
  it("reestablishes entry after a cursor gap before exposing a new occurrence snapshot", async () => {
    const state = fixture();
    await state.entry.open(budgetId);
    await vi.advanceTimersByTimeAsync(100);
    const previous = state.session.getSnapshot().collection!;
    state.records.set(budgetId, occurrenceSnapshot(5));
    state.data.readChanges.mockResolvedValueOnce(
      changeReadResultSchema.parse({
        scope: { kind: "budget", id: budgetId },
        afterRevision: 4,
        state: "resync",
        reason: "history-pruned",
        minimumRetainedRevision: 5,
        scopeRevision: 5,
      }),
    );
    state.observers[0]!.reconcile("initial");
    await vi.advanceTimersByTimeAsync(200);
    expect(state.data.listAccounts).toHaveBeenCalledTimes(2);
    expect(previous.getSnapshot().data).toBeNull();
    expect(state.session.getSnapshot().collection!.getSnapshot()).toMatchObject(
      { status: "ready", scopeRevision: 5, data: occurrenceSnapshot(5) },
    );
  });
  it("repairs silent loss even when realtime is unavailable and releases timers on shutdown", async () => {
    const state = fixture(false);
    await state.entry.open(budgetId);
    await vi.advanceTimersByTimeAsync(100);
    const active = state.session.getSnapshot().collection!;
    expect(active.getSnapshot().status).toBe("ready");
    state.records.set(budgetId, occurrenceSnapshot(5));
    await vi.advanceTimersByTimeAsync(30000);
    expect(active.getSnapshot()).toMatchObject({
      status: "ready",
      scopeRevision: 5,
    });
    expect(state.subscribe).toHaveBeenCalledTimes(3);
    state.lifetime.abort();
    await state.session.settled();
    expect(state.session.getSnapshot()).toMatchObject({
      closed: true,
      collection: null,
    });
    expect(active.getSnapshot().data).toBeNull();
    expect(state.foreground.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
