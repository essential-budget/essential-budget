import { afterEach, describe, expect, it, vi } from "vitest";
import {
  occurrenceMutationIntent,
  occurrenceMutationResultSchema,
  type BudgetOccurrences,
  type OccurrenceMutationResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import {
  budgetId,
  otherBudgetId,
  context,
  occurrenceSnapshot,
  populatedOccurrenceSnapshot,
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
  it("keeps lifecycle-only display inputs stable while publishing actual pending and committed context", async () => {
    const data = populatedOccurrenceSnapshot();
    const lifetime = new AbortController();
    const journal = createBrowserOccurrenceJournal(
      memoryStorage(),
      { instance: context.instanceId, user: context.userId },
      budgetId,
    );
    const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(async () => data);
    const write = deferredAuth<OccurrenceMutationResult>();
    const mutateOccurrence = vi.fn<DataAdapter["mutateOccurrence"]>(
      () => write.promise,
    );
    const store = createBudgetOccurrenceCollection({
      context,
      lifetime: lifetime.signal,
      initial: { budgetId, permission: "owner", scopeRevision: 4 },
      journal,
      data: { readBudgetOccurrences: read, mutateOccurrence },
    });
    cleanups.push(store.dispose);
    await store.refresh();
    const before = store.getSnapshot();
    const reading = deferredAuth<BudgetOccurrences>();
    read.mockImplementationOnce(() => reading.promise);
    const refreshed = store.refresh();
    expect(store.getSnapshot()).toMatchObject({
      status: "ready",
      refreshing: true,
    });
    expect(store.getSnapshot().presentation).toBe(before.presentation);
    reading.reject(platformError("retry_later"));
    await expect(refreshed).rejects.toEqual(platformError("retry_later"));
    expect(store.getSnapshot().presentation).toBe(before.presentation);
    await store.refresh();
    const loaded = store.getSnapshot();
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.reset",
        requestId: context.connectionId,
        budgetId,
        flowId: data.flows[0]!.id,
        scheduleId: data.changes[0]!.scheduleId,
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: 1,
      },
      data.changes[0],
    );
    const notifications: ReturnType<typeof store.getSnapshot>[] = [];
    store.subscribe(() => notifications.push(store.getSnapshot()));
    const saving = store.mutate(command);
    expect(store.getSnapshot().data).toBe(loaded.data);
    expect(store.getSnapshot().presentation!.pending).toEqual([
      { command, status: "saving" },
    ]);
    expect(notifications.at(-1)).toBe(store.getSnapshot());
    const receipt = occurrenceMutationResultSchema.parse({
      requestId: command.requestId,
      scopeRevision: 5,
      entities: [{ kind: "flow", entity: { ...data.flows[0]!, version: 2 } }],
      deleted: [
        { kind: "occurrence-change", id: data.changes[0]!.id, version: 2 },
      ],
    });
    write.resolve(receipt);
    await saving;
    expect(store.getSnapshot()).toMatchObject({
      status: "ready",
      scopeRevision: 4,
      latestRevision: 5,
      pending: [],
    });
    expect(store.getSnapshot().data).toBe(loaded.data);
    expect(store.getSnapshot().presentation!.committed).toEqual([receipt]);
    expect(notifications.at(-1)).toBe(store.getSnapshot());
    const committed = store.getSnapshot().presentation;
    store.recover();
    expect(store.getSnapshot().presentation).toBe(committed);
    lifetime.abort();
    expect(store.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
      presentation: null,
    });
  });
  it("keeps reads available when durability is unavailable and refuses writes before transport", async () => {
    const { collection, read } = fixture();
    await collection.refresh();
    expect(collection.getSnapshot()).toMatchObject({
      status: "ready",
      recoveryError: true,
      data: occurrenceSnapshot(),
    });
    await expect(collection.mutate({})).rejects.toEqual(
      platformError("retry_later"),
    );
    collection.recover();
    expect(collection.getSnapshot().recoveryError).toBe(true);
    expect(read).toHaveBeenCalledOnce();
  });
  it("reports a missing write capability without retaining an uncertain command", async () => {
    const data = populatedOccurrenceSnapshot();
    const journal = createBrowserOccurrenceJournal(
      memoryStorage(),
      { instance: context.instanceId, user: context.userId },
      budgetId,
    );
    const store = createBudgetOccurrenceCollection({
      context,
      lifetime: new AbortController().signal,
      initial: { budgetId, permission: "owner", scopeRevision: 4 },
      journal,
      data: { readBudgetOccurrences: async () => data },
    });
    cleanups.push(store.dispose);
    await store.refresh();
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.reset",
        requestId: context.connectionId,
        budgetId,
        flowId: data.flows[0]!.id,
        scheduleId: data.changes[0]!.scheduleId,
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: 1,
      },
      data.changes[0],
    );
    await expect(store.mutate(command)).rejects.toEqual(
      platformError("capability_unavailable"),
    );
    expect(journal.read()).toEqual([]);
    expect(store.getSnapshot()).toMatchObject({
      status: "ready",
      pending: [],
      recoveryError: false,
    });
  });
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
