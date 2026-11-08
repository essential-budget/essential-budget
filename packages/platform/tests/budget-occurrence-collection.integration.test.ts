import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetOccurrences } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import type { DataAdapter } from "../src/data-adapter.js";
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
});
function fixture(alreadyAborted = false) {
  const lifetime = new AbortController();
  if (alreadyAborted) lifetime.abort();
  const readBudgetOccurrences = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => occurrenceSnapshot(),
  );
  const collection = createBudgetOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    initial: { budgetId, permission: "owner", scopeRevision: 4 },
    data: { readBudgetOccurrences },
  });
  cleanups.push(collection.dispose);
  return { collection, lifetime, read: readBudgetOccurrences };
}
describe("scoped complete occurrence collection", () => {
  it("coalesces refreshes and distinguishes loading from an authorized empty result", async () => {
    const { collection, read } = fixture();
    const loading = collection.getSnapshot();
    expect(loading).toMatchObject({
      status: "loading",
      data: null,
      refreshing: false,
      permission: "owner",
      pending: [],
    });
    expect(collection.getSnapshot()).toBe(loading);
    const first = collection.refresh();
    expect(collection.refresh()).toBe(first);
    expect(collection.getSnapshot().refreshing).toBe(true);
    await first;
    expect(read).toHaveBeenCalledExactlyOnceWith(
      context,
      { budgetId },
      { signal: expect.any(AbortSignal) },
    );
    expect(collection.getSnapshot()).toMatchObject({
      status: "ready",
      data: occurrenceSnapshot(),
      permission: "view",
      refreshing: false,
      error: null,
      pending: [],
    });
    expect(Object.isFrozen(collection.getSnapshot().data?.accounts)).toBe(true);
    expect(loading.data).toBeNull();
  });
  it("keeps one complete previous snapshot during refresh and replaces it atomically", async () => {
    const { collection, read } = fixture();
    await collection.refresh();
    const before = collection.getSnapshot().data;
    const gate = deferredAuth<BudgetOccurrences>();
    read.mockImplementationOnce(() => gate.promise);
    const pending = collection.refresh();
    await Promise.resolve();
    expect(collection.getSnapshot()).toMatchObject({
      status: "ready",
      refreshing: true,
      scopeRevision: 4,
    });
    expect(collection.getSnapshot().data).toBe(before);
    gate.resolve({ ...occurrenceSnapshot(5), permission: "edit" });
    await pending;
    expect(collection.getSnapshot()).toMatchObject({
      status: "ready",
      scopeRevision: 5,
      permission: "edit",
      refreshing: false,
    });
    expect(collection.getSnapshot().data).not.toBe(before);
    expect(before?.scopeRevision).toBe(4);
  });
  it("retains a marked previous snapshot on transient error and permits bounded caller retry", async () => {
    const { collection, read } = fixture();
    await collection.refresh();
    const before = collection.getSnapshot().data;
    read.mockRejectedValueOnce(new Error("Synthetic private diagnostic"));
    await expect(collection.refresh()).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(collection.getSnapshot()).toMatchObject({
      status: "error",
      error: platformError("retry_later"),
      refreshing: false,
    });
    expect(collection.getSnapshot().data).toBe(before);
    await collection.refresh();
    expect(read).toHaveBeenCalledTimes(3);
    expect(collection.getSnapshot()).toMatchObject({
      status: "ready",
      error: null,
    });
  });
  it("refuses foreign and older complete replies without replacing financial state", async () => {
    const { collection, read } = fixture();
    for (const invalid of [
      occurrenceSnapshot(4, otherBudgetId),
      occurrenceSnapshot(3),
    ]) {
      read.mockResolvedValueOnce(invalid);
      await expect(collection.refresh()).rejects.toEqual(
        platformError("retry_later"),
      );
      expect(collection.getSnapshot()).toMatchObject({
        status: "error",
        data: null,
        scopeRevision: 4,
      });
    }
    await collection.refresh();
    expect(collection.getSnapshot().status).toBe("ready");
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "clears data and prevents resurrection after %s",
    async (code) => {
      const { collection, read } = fixture();
      await collection.refresh();
      read.mockRejectedValueOnce(platformError(code));
      await expect(collection.refresh()).rejects.toEqual(platformError(code));
      expect(collection.getSnapshot()).toMatchObject({
        status: "denied",
        data: null,
        permission: null,
        error: platformError(code),
      });
      await expect(collection.refresh()).rejects.toEqual(platformError(code));
      expect(read).toHaveBeenCalledTimes(2);
    },
  );
  it("interrupts a noncooperative read, drains cleanup and ignores its late reply", async () => {
    const { collection, lifetime, read } = fixture();
    const gate = deferredAuth<BudgetOccurrences>();
    read.mockImplementationOnce(() => gate.promise);
    const changed = vi.fn();
    collection.subscribe(changed);
    const pending = collection.refresh();
    await Promise.resolve();
    const signal = read.mock.calls[0]![2]?.signal;
    const settled = collection.settled();
    lifetime.abort();
    await expect(pending).rejects.toEqual(platformError("cancelled"));
    await settled;
    expect(signal?.aborted).toBe(true);
    expect(collection.getSnapshot()).toMatchObject({
      status: "closed",
      closed: true,
      permission: null,
      data: null,
      refreshing: false,
      error: null,
    });
    const count = changed.mock.calls.length;
    gate.resolve(occurrenceSnapshot(9));
    await collection.settled();
    await expect(collection.refresh()).rejects.toEqual(
      platformError("cancelled"),
    );
    expect(collection.getSnapshot().data).toBeNull();
    expect(changed).toHaveBeenCalledTimes(count);
  });
  it("cleans subscriptions and never dispatches an already cancelled lifetime", async () => {
    const state = fixture();
    const changed = vi.fn();
    const stop = state.collection.subscribe(changed);
    stop();
    await state.collection.refresh();
    expect(changed).not.toHaveBeenCalled();
    state.collection.dispose();
    state.collection.dispose();
    state.collection.subscribe(changed)();
    const closed = fixture(true);
    await expect(closed.collection.refresh()).rejects.toEqual(
      platformError("cancelled"),
    );
    expect(closed.read).not.toHaveBeenCalled();
  });
});
