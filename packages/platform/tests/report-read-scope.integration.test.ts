import { afterEach, describe, expect, it, vi } from "vitest";
import { captureReportReadScope } from "../src/report-read-scope.js";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import type { BudgetOccurrenceSession } from "../src/budget-occurrence-session.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { platformError } from "@essential-budget/core/errors";
import {
  budgetId,
  otherBudgetId,
  context,
  occurrenceSnapshot,
} from "./budget-occurrence-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
});
async function fixture() {
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(async () =>
    occurrenceSnapshot(),
  );
  const collection = createBudgetOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    initial: { budgetId, permission: "view", scopeRevision: 4 },
    data: { readBudgetOccurrences: read },
    journal: { read: () => [], put: () => {}, remove: () => {} },
  });
  await collection.refresh();
  const listeners = new Set<() => void>();
  let state: ReturnType<BudgetOccurrenceSession["getSnapshot"]> = {
    budgetId,
    collection,
    convergence: null,
    closed: false,
  };
  const source: BudgetOccurrenceSession = {
    getSnapshot: () => state,
    settled: async () => {},
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      state = { ...state, closed: true };
      for (const listener of listeners) listener();
      listeners.clear();
    },
  };
  function publish(patch: Partial<typeof state>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  const expected = { budgetId, scopeRevision: 4 };
  cleanups.push(() => {
    lifetime.abort();
    source.dispose();
    collection.dispose();
  });
  return { lifetime, read, collection, source, expected, publish, listeners };
}
describe("report lifetime from the actual committed collection", () => {
  it("accepts viewer reads, detaches the expected scope and removes observers on disposal", async () => {
    const f = await fixture();
    const owned = captureReportReadScope({
      source: f.source,
      expected: f.expected,
      lifetime: f.lifetime.signal,
    });
    f.expected.budgetId = otherBudgetId;
    f.expected.scopeRevision = 9;
    expect(() => owned.assertActive()).not.toThrow();
    expect(f.listeners.size).toBe(1);
    owned.dispose();
    owned.dispose();
    expect(owned.signal.aborted).toBe(true);
    expect(f.listeners.size).toBe(0);
    expect(() => owned.assertActive()).toThrow();
  });
  it.each(["budget", "replacement", "closed", "session"] as const)(
    "invalidates a prepared report on %s changes",
    async (boundary) => {
      const f = await fixture();
      const owned = captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: f.lifetime.signal,
      });
      cleanups.push(owned.dispose);
      if (boundary === "budget") f.publish({ budgetId: otherBudgetId });
      else if (boundary === "replacement") f.publish({ collection: null });
      else if (boundary === "closed") f.publish({ closed: true });
      else f.lifetime.abort();
      expect(owned.signal.aborted).toBe(true);
      expect(() => owned.assertActive()).toThrow();
    },
  );
  it("invalidates as soon as a new read starts and never rebases after that read completes", async () => {
    const f = await fixture();
    const owned = captureReportReadScope({
      source: f.source,
      expected: f.expected,
      lifetime: f.lifetime.signal,
    });
    cleanups.push(owned.dispose);
    f.read.mockResolvedValueOnce(occurrenceSnapshot(5));
    const reading = f.collection.refresh();
    expect(owned.signal.aborted).toBe(true);
    await reading;
    expect(() => owned.assertActive()).toThrow();
    expect(f.collection.getSnapshot().scopeRevision).toBe(5);
    expect(() =>
      captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: f.lifetime.signal,
      }),
    ).toThrow();
    const fresh = captureReportReadScope({
      source: f.source,
      expected: { budgetId, scopeRevision: 5 },
      lifetime: f.lifetime.signal,
    });
    expect(() => fresh.assertActive()).not.toThrow();
    fresh.dispose();
  });
  it("rejects denied or unavailable collections and failed reads without inventing owner permission", async () => {
    const f = await fixture();
    f.read.mockRejectedValueOnce(platformError("denied"));
    await expect(f.collection.refresh()).rejects.toMatchObject({
      code: "denied",
    });
    expect(() =>
      captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: f.lifetime.signal,
      }),
    ).toThrow();
    expect(f.listeners.size).toBe(0);
    f.publish({ collection: null });
    expect(() =>
      captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: f.lifetime.signal,
      }),
    ).toThrow();
  });
  it("rejects pre-cancellation and removes observers if subscription ends the scope", async () => {
    const f = await fixture();
    expect(() =>
      captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: AbortSignal.abort(),
      }),
    ).toThrow();
    const subscribe = f.source.subscribe;
    vi.spyOn(f.source, "subscribe").mockImplementation((listener) => {
      const stop = subscribe(listener);
      f.lifetime.abort();
      return stop;
    });
    expect(() =>
      captureReportReadScope({
        source: f.source,
        expected: f.expected,
        lifetime: f.lifetime.signal,
      }),
    ).toThrow();
    expect(f.listeners.size).toBe(0);
  });
});
