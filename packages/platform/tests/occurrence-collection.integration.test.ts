import { afterEach, describe, expect, it, vi } from "vitest";
import {
  occurrenceMutationIntent,
  occurrenceIntentCommand,
  occurrenceMutationResultSchema,
  type BudgetOccurrences,
  type OccurrenceMutationResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createOccurrenceCollection } from "../src/occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  budgetId,
  context,
  populatedOccurrenceSnapshot,
} from "./budget-occurrence-fixture.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(storage = memoryStorage(), aborted = false) {
  const initial = populatedOccurrenceSnapshot();
  const baseline = initial.changes[0]!;
  const command = occurrenceMutationIntent(
    {
      command: "occurrence.update",
      requestId: id(900),
      budgetId,
      flowId: baseline.flowId,
      scheduleId: baseline.scheduleId,
      position: baseline.position,
      expectedFlowVersion: 1,
      expectedVersion: 1,
      patch: { name: { operation: "set", value: "Changed" } },
    },
    baseline,
  );
  const reset = occurrenceMutationIntent(
    {
      command: "occurrence.reset",
      requestId: id(900),
      budgetId,
      flowId: baseline.flowId,
      scheduleId: baseline.scheduleId,
      position: baseline.position,
      expectedFlowVersion: 1,
      expectedVersion: 1,
    },
    baseline,
  );
  const receipt = occurrenceMutationResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: 5,
    deleted: [],
    entities: [
      { kind: "flow", entity: { ...initial.flows[0]!, version: 2 } },
      {
        kind: "occurrence-change",
        entity: { ...baseline, name: "Changed", version: 2 },
      },
    ],
  });
  const resetReceipt = occurrenceMutationResultSchema.parse({
    ...receipt,
    entities: receipt.entities.filter((row) => row.kind === "flow"),
    deleted: [{ kind: "occurrence-change", id: baseline.id, version: 2 }],
  });
  const lifetime = new AbortController();
  if (aborted) lifetime.abort();
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(async () => initial);
  const write = vi.fn<DataAdapter["mutateOccurrence"]>(async () => receipt);
  const store = createOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    initial: { budgetId, permission: "owner", scopeRevision: 4 },
    data: {
      readBudgetOccurrences: read,
      mutateOccurrence: write,
      mutateFlowAccountReplacement: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateFlowCategoryReplacement: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateHistoryDeletion: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateOccurrenceBatch: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateOccurrenceMove: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateOccurrenceSave: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateTransaction: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
      mutateResolution: vi.fn(async () => {
        throw platformError("capability_unavailable");
      }),
    },
    journal,
  });
  cleanups.push(store.dispose);
  return {
    store,
    lifetime,
    read,
    write,
    journal,
    storage,
    initial,
    command,
    reset,
    receipt,
    resetReceipt,
  };
}

describe("scoped occurrence mutation owner", () => {
  it("observes only committed writes after publication and isolates observer failures and mutation", async () => {
    const f = fixture();
    const held = deferredAuth<OccurrenceMutationResult>();
    f.write.mockImplementationOnce(() => held.promise);
    const second = vi.fn();
    const observedPending: unknown[] = [];
    const remove = f.store.subscribeCommitted((receipt) => {
      observedPending.push(f.store.getSnapshot().pending);
      receipt.scopeRevision = 999;
      throw Error("Synthetic observer refusal");
    });
    f.store.subscribeCommitted(second);
    await f.store.refresh();
    expect(second).not.toHaveBeenCalled();
    const saving = f.store.mutate(f.command);
    expect(f.store.mutate(f.command)).toBe(saving);
    expect(second).not.toHaveBeenCalled();
    held.resolve(f.receipt);
    await expect(saving).resolves.toEqual(f.receipt);
    expect(second).toHaveBeenCalledExactlyOnceWith(f.receipt);
    expect(observedPending).toEqual([[]]);
    expect(f.receipt.scopeRevision).toBe(5);
    remove();
    await expect(f.store.refresh()).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(second).toHaveBeenCalledTimes(1);
  });
  it("waits for exact committed recovery and never treats uncertainty as feedback", async () => {
    const f = fixture();
    const listener = vi.fn();
    f.store.subscribeCommitted(listener);
    f.write.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(listener).not.toHaveBeenCalled();
    await expect(f.store.retry(f.command.requestId)).resolves.toEqual(
      f.receipt,
    );
    expect(listener).toHaveBeenCalledExactlyOnceWith(f.receipt);
  });
  it("retires committed observers and rejects late completion after lifetime cancellation", async () => {
    const f = fixture();
    const held = deferredAuth<OccurrenceMutationResult>();
    f.write.mockImplementationOnce(() => held.promise);
    const listener = vi.fn();
    const stop = f.store.subscribeCommitted(listener);
    const saving = f.store.mutate(f.command);
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
    const cancelled = expect(saving).rejects.toEqual(
      platformError("cancelled"),
    );
    f.lifetime.abort();
    held.resolve(f.receipt);
    await cancelled;
    expect(listener).not.toHaveBeenCalled();
    stop();
    f.store.subscribeCommitted(listener)();
  });
  it("honors unsubscribe and retirement during committed observation", async () => {
    const f = fixture();
    const removed = vi.fn();
    f.store.subscribeCommitted(removed)();
    f.store.subscribeCommitted(() => f.store.dispose());
    const later = vi.fn();
    f.store.subscribeCommitted(later);
    await expect(f.store.mutate(f.command)).resolves.toEqual(f.receipt);
    expect(removed).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
  });

  it("accepts independent flow writes out of order without advancing the complete-read cursor", async () => {
    const f = fixture();
    const secondFlow = {
      ...f.initial.flows[0]!,
      id: id(51),
      schedules: f.initial.flows[0]!.schedules.map((row) => ({
        ...row,
        id: id(61),
        flowId: id(51),
      })),
    };
    const secondChange = {
      ...f.initial.changes[0]!,
      id: id(71),
      flowId: id(51),
      scheduleId: id(61),
    };
    f.initial.flows.push(secondFlow);
    f.initial.changes.push(secondChange);
    f.initial.permission = "edit";
    await f.store.refresh();
    const secondCommand = occurrenceMutationIntent(
      {
        ...occurrenceIntentCommand(f.command),
        requestId: id(901),
        flowId: id(51),
        scheduleId: id(61),
      },
      secondChange,
    );
    const secondReceipt = occurrenceMutationResultSchema.parse({
      requestId: id(901),
      scopeRevision: 6,
      deleted: [],
      entities: [
        { kind: "flow", entity: { ...secondFlow, version: 2 } },
        {
          kind: "occurrence-change",
          entity: { ...secondChange, name: "Changed", version: 2 },
        },
      ],
    });
    const gate = deferredAuth<OccurrenceMutationResult>();
    f.write
      .mockImplementationOnce(() => gate.promise)
      .mockResolvedValueOnce(secondReceipt);
    const first = f.store.mutate(f.command);
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledOnce());
    await f.store.mutate(secondCommand);
    expect(f.store.getSnapshot().rows[0]!.pending).toEqual([
      { command: f.command, status: "saving" },
    ]);
    gate.resolve(f.receipt);
    await first;
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      latestRevision: 6,
      pending: [],
    });
    expect(f.store.getSnapshot().rows[0]!.committed).toEqual([
      f.receipt,
      secondReceipt,
    ]);
    expect(
      f.store.getSnapshot().confirmed[0]!.flows.map((row) => row.version),
    ).toEqual([1, 1]);
    expect(f.journal.read()).toEqual([]);
  });
  it("does not repopulate a revoked read with a later successful write response", async () => {
    const f = fixture();
    const committed = vi.fn();
    f.store.subscribeCommitted(committed);
    await f.store.refresh();
    const read = deferredAuth<BudgetOccurrences>();
    const write = deferredAuth<OccurrenceMutationResult>();
    f.read.mockImplementationOnce(() => read.promise);
    f.write.mockImplementationOnce(() => write.promise);
    const refreshing = f.store.refresh();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    const saving = f.store.mutate(f.command);
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledOnce());
    read.reject(platformError("denied"));
    await expect(refreshing).rejects.toEqual(platformError("denied"));
    write.resolve(f.receipt);
    await saving;
    expect(f.store.getSnapshot()).toMatchObject({
      permission: null,
      rows: [],
      confirmed: [],
      pending: [],
      scopeRevision: 4,
    });
    expect(f.journal.read()).toEqual([]);
    expect(committed).not.toHaveBeenCalled();
  });
  it("persists original intent, sends the strict public command and retains a separate committed receipt", async () => {
    const f = fixture();
    await f.store.refresh();
    const before = f.store.getSnapshot();
    const gate = deferredAuth<OccurrenceMutationResult>();
    f.write.mockImplementationOnce(() => gate.promise);
    const pending = f.store.mutate(f.command);
    expect(f.store.mutate(f.command)).toBe(pending);
    expect(f.journal.read()).toEqual([f.command]);
    expect(f.store.getSnapshot().rows[0]!.pending).toEqual([
      { command: f.command, status: "saving" },
    ]);
    expect(f.store.getSnapshot().confirmed).toBe(before.confirmed);
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledOnce());
    expect(f.write).toHaveBeenCalledExactlyOnceWith(
      context,
      occurrenceIntentCommand(f.command),
      { signal: expect.any(AbortSignal) },
    );
    expect(f.write.mock.calls[0]![1]).not.toHaveProperty("baseline");
    gate.resolve(f.receipt);
    await expect(pending).resolves.toEqual(f.receipt);
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      latestRevision: 5,
      pending: [],
      recoveryError: false,
    });
    expect(f.store.getSnapshot().confirmed).toBe(before.confirmed);
    expect(f.store.getSnapshot().rows[0]!).toMatchObject({
      data: f.initial,
      committed: [f.receipt],
      pending: [],
    });
    expect(f.journal.read()).toEqual([]);
    f.read.mockResolvedValueOnce({
      ...f.initial,
      scopeRevision: 5,
      changes: [{ ...f.initial.changes[0]!, name: "Changed", version: 2 }],
      flows: [{ ...f.initial.flows[0]!, version: 2 }],
    });
    await f.store.refresh();
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 5,
      latestRevision: 5,
      readGeneration: 2,
    });
    expect(f.store.getSnapshot().rows[0]!.committed).toEqual([]);
  });
  it("preserves unknown outcomes for exact retry and suppresses recovered optimism after a newer complete read", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.reset)).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(f.store.getSnapshot().pending[0]!.status).toBe("uncertain");
    expect(f.store.getSnapshot().rows[0]!.pending[0]!.command).toEqual(f.reset);
    f.store.dispose();
    const recovered = fixture(f.storage);
    recovered.read.mockResolvedValueOnce({
      ...recovered.initial,
      scopeRevision: 6,
      changes: [],
      flows: [{ ...recovered.initial.flows[0]!, version: 3 }],
    });
    await recovered.store.refresh();
    const before = recovered.store.getSnapshot().confirmed;
    expect(recovered.store.getSnapshot().rows[0]!.pending).toEqual([]);
    expect(recovered.store.getSnapshot().pending[0]!.status).toBe("uncertain");
    recovered.write.mockResolvedValueOnce(f.resetReceipt);
    await expect(recovered.store.retry(f.reset.requestId)).resolves.toEqual(
      f.resetReceipt,
    );
    expect(recovered.write.mock.calls[0]![1]).toEqual(
      occurrenceIntentCommand(f.reset),
    );
    expect(recovered.store.getSnapshot()).toMatchObject({
      scopeRevision: 6,
      latestRevision: 6,
      pending: [],
    });
    expect(recovered.store.getSnapshot().confirmed).toBe(before);
    expect(recovered.store.getSnapshot().rows[0]!.committed).toEqual([]);
    expect(recovered.journal.read()).toEqual([]);
  });
  it("rejects mismatched receipts as unknown without losing original intent", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockResolvedValueOnce({ ...f.receipt, requestId: id(999) });
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(f.journal.read()).toEqual([f.command]);
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      latestRevision: 4,
    });
    expect(f.store.getSnapshot().rows[0]!.committed).toEqual([]);
    await expect(f.store.retry(f.command.requestId)).resolves.toEqual(
      f.receipt,
    );
    expect(f.write).toHaveBeenCalledTimes(2);
    expect(f.journal.read()).toEqual([]);
  });
  it("rolls back definitive conflicts while leaving the original snapshot and payment identities intact", async () => {
    const f = fixture();
    f.initial.openTransactions = [
      {
        id: id(80),
        budgetId,
        flowId: f.command.flowId,
        scheduleId: f.command.scheduleId,
        position: 1,
        amount: 25,
        date: "2026-01-01",
        description: null,
        source: "manual",
        sourceIdentity: null,
        receiptId: null,
        historyId: null,
        balanceState: "applied",
        version: 1,
        createdAt: "2026-01-01T12:00:00.000Z",
        updatedAt: "2026-01-01T12:00:00.000Z",
      },
    ];
    await f.store.refresh();
    const before = f.store.getSnapshot().confirmed;
    f.write.mockRejectedValueOnce(platformError("version_conflict"));
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("version_conflict"),
    );
    expect(f.store.getSnapshot().confirmed).toBe(before);
    expect(f.store.getSnapshot().rows[0]!.data.openTransactions[0]!.id).toBe(
      id(80),
    );
    expect(f.store.getSnapshot().rows[0]!.pending).toEqual([]);
    expect(f.store.getSnapshot().pending).toEqual([]);
    expect(f.journal.read()).toEqual([]);
  });
  it("serializes a parent flow, refuses conflicting request reuse and coalesces exact retries", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<OccurrenceMutationResult>();
    f.write.mockImplementationOnce(() => gate.promise);
    const first = f.store.mutate(f.command);
    await expect(
      f.store.mutate({ ...f.command, requestId: id(901) }),
    ).rejects.toEqual(platformError("retry_later"));
    await expect(f.store.mutate(f.reset)).rejects.toEqual(
      platformError("invalid_input"),
    );
    await expect(f.store.refresh()).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(f.store.retry(f.command.requestId)).toBe(first);
    gate.resolve(f.receipt);
    await first;
    expect(f.write).toHaveBeenCalledOnce();
    await expect(f.store.retry(f.command.requestId)).rejects.toEqual(
      platformError("invalid_input"),
    );
  });
  it("ignores a read started before a write and refuses a later read behind the committed revision", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<BudgetOccurrences>();
    f.read.mockImplementationOnce(() => gate.promise);
    const refreshing = f.store.refresh();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    await f.store.mutate(f.command);
    gate.resolve(f.initial);
    await refreshing;
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      latestRevision: 5,
      readGeneration: 1,
    });
    await expect(f.store.refresh()).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(f.store.getSnapshot().rows[0]!.committed).toEqual([f.receipt]);
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "clears all financial state on write %s",
    async (code) => {
      const f = fixture();
      await f.store.refresh();
      f.write.mockRejectedValueOnce(platformError(code));
      await expect(f.store.mutate(f.command)).rejects.toEqual(
        platformError(code),
      );
      expect(f.store.getSnapshot()).toMatchObject({
        permission: null,
        rows: [],
        confirmed: [],
        pending: [],
      });
      await expect(f.store.refresh()).rejects.toEqual(
        platformError("retry_later"),
      );
      expect(f.store.getSnapshot().rows).toEqual([]);
      await expect(
        f.store.mutate({ ...f.command, requestId: id(901) }),
      ).rejects.toEqual(platformError("denied"));
    },
  );
  it("clears committed receipts on read denial and refuses viewer/foreign/malformed mutations", async () => {
    const f = fixture();
    await f.store.refresh();
    await f.store.mutate(f.command);
    f.read.mockRejectedValueOnce(platformError("denied"));
    await expect(f.store.refresh()).rejects.toEqual(platformError("denied"));
    expect(f.store.getSnapshot()).toMatchObject({
      permission: null,
      rows: [],
      confirmed: [],
    });
    const viewer = fixture();
    viewer.read.mockResolvedValueOnce({
      ...viewer.initial,
      permission: "view",
    });
    await viewer.store.refresh();
    await expect(viewer.store.mutate(viewer.command)).rejects.toEqual(
      platformError("denied"),
    );
    await expect(
      viewer.store.mutate({ ...viewer.command, budgetId: id(99) }),
    ).rejects.toEqual(platformError("invalid_input"));
    await expect(viewer.store.mutate({})).rejects.toEqual(
      platformError("invalid_input"),
    );
    expect(viewer.write).not.toHaveBeenCalled();
  });
  it("blocks writes on journal storage failure and explicitly recovers failed receipt cleanup", async () => {
    const f = fixture();
    await f.store.refresh();
    const put = vi.spyOn(f.storage, "setItem").mockImplementationOnce(() => {
      throw new Error("Synthetic storage refusal");
    });
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    expect(f.write).not.toHaveBeenCalled();
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("retry_later"),
    );
    put.mockRestore();
    f.store.recover();
    vi.spyOn(f.storage, "removeItem").mockImplementationOnce(() => {
      throw new Error("Synthetic cleanup refusal");
    });
    await f.store.mutate(f.command);
    expect(f.store.getSnapshot()).toMatchObject({
      recoveryError: true,
      pending: [],
      latestRevision: 5,
    });
    expect(f.journal.read()).toEqual([f.command]);
    f.store.recover();
    expect(f.store.getSnapshot().recoveryError).toBe(false);
    expect(f.journal.read()).toEqual([]);
    expect(f.write).toHaveBeenCalledOnce();
  });
  it("cancels retired scope work, preserves its journal and ignores a late committed reply", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<OccurrenceMutationResult>();
    f.write.mockImplementationOnce(() => gate.promise);
    const changed = vi.fn();
    f.store.subscribe(changed);
    const pending = f.store.mutate(f.command);
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledOnce());
    const draining = f.store.settled();
    f.lifetime.abort();
    await expect(pending).rejects.toEqual(platformError("cancelled"));
    await draining;
    const count = changed.mock.calls.length;
    expect(f.store.getSnapshot()).toMatchObject({
      closed: true,
      rows: [],
      confirmed: [],
      pending: [],
      error: null,
    });
    expect(f.write.mock.calls[0]![2]?.signal?.aborted).toBe(true);
    expect(f.journal.read()).toEqual([f.command]);
    gate.resolve(f.receipt);
    await f.store.settled();
    expect(changed).toHaveBeenCalledTimes(count);
    expect(f.store.getSnapshot().rows).toEqual([]);
    await expect(f.store.mutate(f.command)).rejects.toEqual(
      platformError("cancelled"),
    );
    const closed = fixture(memoryStorage(), true);
    await expect(closed.store.refresh()).rejects.toEqual(
      platformError("cancelled"),
    );
    expect(closed.read).not.toHaveBeenCalled();
  });
});
