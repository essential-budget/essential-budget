import { afterEach, describe, expect, it, vi } from "vitest";
import {
  occurrenceMutationResultSchema,
  type OccurrenceWriteResult,
} from "@essential-budget/core";
import { createBalanceFeedbackSession } from "../src/balance-feedback-session.js";
import {
  budgetId,
  context,
  populatedOccurrenceSnapshot,
} from "./budget-occurrence-fixture.js";

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
});
function receipt(version = 2, before = 1000, after = 975, scopeRevision = 5) {
  const data = populatedOccurrenceSnapshot();
  return occurrenceMutationResultSchema.parse({
    requestId: context.connectionId,
    scopeRevision,
    entities: [
      { kind: "flow", entity: { ...data.flows[0]!, version: 2 } },
      {
        kind: "occurrence-change",
        entity: { ...data.changes[0]!, version: 2 },
      },
      {
        kind: "account",
        entity: { ...data.accounts[0]!, version, balance: after },
        balanceBefore: before,
      },
    ],
    deleted: [],
  });
}
function fixture(aborted = false) {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  if (aborted) lifetime.abort();
  const state: {
    budgetId: string;
    permission: "owner" | null;
    closed: boolean;
    scopeRevision: number;
  } = {
    budgetId,
    permission: "owner",
    closed: false,
    scopeRevision: 4,
  };
  const stateListeners = new Set<() => void>();
  const commits = new Set<(receipt: OccurrenceWriteResult) => void>();
  const present = vi.fn(),
    clear = vi.fn();
  const source = {
    getSnapshot: () => ({ ...state }),
    subscribe(listener: () => void) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    subscribeCommitted(listener: (receipt: OccurrenceWriteResult) => void) {
      commits.add(listener);
      return () => {
        commits.delete(listener);
      };
    },
  };
  const owner = createBalanceFeedbackSession({
    budgetId,
    lifetime: lifetime.signal,
    source,
    present,
    clear,
  });
  stops.push(owner.dispose);
  return {
    owner,
    lifetime,
    state,
    stateListeners,
    commits,
    present,
    clear,
    emit(value: OccurrenceWriteResult) {
      for (const listener of commits) listener(value);
    },
    changed() {
      for (const listener of stateListeners) listener();
    },
  };
}
describe("scoped confirmed balance feedback", () => {
  it("settles one own-write burst after 500 ms and ignores reads and duplicate retries", () => {
    const f = fixture();
    f.changed();
    vi.advanceTimersByTime(500);
    expect(f.present).not.toHaveBeenCalled();
    f.emit(receipt());
    vi.advanceTimersByTime(200);
    f.emit(receipt(3, 975, 900, 6));
    vi.advanceTimersByTime(499);
    f.emit(receipt(3, 975, 900, 6));
    expect(f.present).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(f.present).toHaveBeenCalledExactlyOnceWith([
      {
        accountId: populatedOccurrenceSnapshot().accounts[0]!.id,
        name: "Synthetic current",
        before: 1000,
        after: 900,
        version: 3,
      },
    ]);
    f.emit(receipt());
    vi.advanceTimersByTime(500);
    expect(f.present).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("suppresses empty and net-zero changes and older receipts than a complete read", () => {
    const f = fixture();
    const old = receipt();
    f.emit({
      ...old,
      entities: old.entities.map((entry) =>
        entry.kind === "account"
          ? { kind: entry.kind, entity: entry.entity }
          : entry,
      ),
    });
    expect(vi.getTimerCount()).toBe(0);
    f.emit(receipt());
    f.emit(receipt(3, 975, 1000, 6));
    vi.advanceTimersByTime(500);
    expect(f.present).not.toHaveBeenCalled();
    f.emit(receipt());
    f.state.scopeRevision = 10;
    f.emit(receipt(4, 1000, 900, 7));
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["permission", "budget", "closed", "abort"] as const)(
    "clears queued/private feedback on %s retirement",
    (reason) => {
      const f = fixture();
      const late = [...f.commits][0]!;
      f.emit(receipt());
      if (reason === "permission") f.state.permission = null;
      else if (reason === "budget") f.state.budgetId = context.instanceId;
      else if (reason === "closed") f.state.closed = true;
      else f.lifetime.abort();
      f.changed();
      late(receipt(3, 975, 900, 6));
      vi.advanceTimersByTime(500);
      expect(f.present).not.toHaveBeenCalled();
      expect(f.clear).toHaveBeenCalledTimes(1);
      expect(f.commits.size).toBe(0);
      expect(f.stateListeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("rechecks scope at timer expiry and accepts already-aborted lifetimes without subscriptions", () => {
    const f = fixture();
    f.emit(receipt());
    f.state.permission = null;
    vi.advanceTimersByTime(500);
    expect(f.present).not.toHaveBeenCalled();
    expect(f.clear).toHaveBeenCalledTimes(1);
    const aborted = fixture(true);
    expect(aborted.clear).toHaveBeenCalledTimes(1);
    expect(aborted.commits.size).toBe(0);
  });
  it("isolates presentation and cleanup failures while keeping later committed facts available", () => {
    const f = fixture();
    f.present.mockImplementationOnce(() => {
      throw Error("Synthetic toast refusal");
    });
    f.emit(receipt());
    expect(() => vi.advanceTimersByTime(500)).not.toThrow();
    f.emit(receipt(3, 975, 900, 6));
    vi.advanceTimersByTime(500);
    expect(f.present).toHaveBeenCalledTimes(2);
    f.clear.mockImplementationOnce(() => {
      throw Error("Synthetic dismissal refusal");
    });
    expect(f.owner.dispose).not.toThrow();
  });
});
