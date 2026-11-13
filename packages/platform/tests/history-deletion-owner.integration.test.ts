import { afterEach, describe, expect, it, vi } from "vitest";
import {
  presentBudgetOccurrences,
  type BudgetOccurrences,
  type HistoryDeletionResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { historyDeletionOwnerFixture } from "./history-deletion-owner-fixture.js";
import { budgetId, context } from "./budget-occurrence-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(storage = memoryStorage(), available = true) {
  const values = historyDeletionOwnerFixture();
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateHistoryDeletion"]>(
    async () => values.receipt,
  );
  const editWrite = vi.fn<DataAdapter["mutateOccurrence"]>(async () => {
    throw platformError("transport_outcome_unknown");
  });
  const store = createBudgetOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    journal,
    initial: { budgetId, permission: "owner", scopeRevision: 5 },
    data: {
      readBudgetOccurrences: read,
      mutateOccurrence: editWrite,
      ...(available ? { mutateHistoryDeletion: write } : {}),
    },
  });
  cleanups.push(store.dispose);
  return {
    ...values,
    storage,
    journal,
    lifetime,
    read,
    write,
    editWrite,
    store,
  };
}
const window = { from: null, until: "2026-01-15", locale: "en-US" };

describe("durable explicit History deletion owner", () => {
  it("journals the original archive, sends only the command and reloads complete canonical state", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<HistoryDeletionResult>();
    const full = deferredAuth<BudgetOccurrences>();
    f.read.mockReturnValue(full.promise);
    f.write.mockImplementation(async (sentContext, command, options) => {
      expect(sentContext).toEqual(context);
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      expect(f.journal.read()).toEqual([f.intent]);
      expect(command).toEqual(f.command);
      expect(command).not.toHaveProperty("baseline");
      return gate.promise;
    });
    const pending = f.store.mutate(f.intent);
    expect(f.store.getSnapshot().pending).toMatchObject([
      {
        operation: "history.delete",
        resource: `budget:${budgetId}`,
        status: "saving",
      },
    ]);
    expect(
      presentBudgetOccurrences(f.store.getSnapshot().presentation!, window)
        .history,
    ).toEqual(f.initial.history);
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    gate.resolve(f.receipt);
    await expect(pending).resolves.toEqual(f.receipt);
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 5,
      latestRevision: 6,
      pending: [],
      refreshing: true,
    });
    expect(f.store.getSnapshot().data).toEqual(f.initial);
    const shown = presentBudgetOccurrences(
      f.store.getSnapshot().presentation!,
      window,
    );
    expect(shown.history).toEqual([]);
    expect(shown.openOccurrences).toEqual([]);
    expect(shown.accounts).toEqual(f.initial.accounts);
    expect(shown.flows).toEqual(f.initial.flows);
    expect(f.journal.read()).toEqual([]);
    full.resolve(f.committed);
    await f.store.settled();
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.store.getSnapshot()).toMatchObject({
      data: f.committed,
      scopeRevision: 6,
      latestRevision: 6,
      error: null,
    });
    expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
  });
  it("replaces a read invalidated by a concurrent committed deletion before declaring reload settled", async () => {
    const f = fixture();
    await f.store.refresh();
    const earlier = deferredAuth<BudgetOccurrences>();
    f.read.mockReturnValueOnce(earlier.promise).mockResolvedValue(f.committed);
    const refreshing = f.store.refresh();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
    earlier.resolve(f.initial);
    await refreshing;
    await f.store.settled();
    expect(f.read).toHaveBeenCalledTimes(3);
    expect(f.store.getSnapshot()).toMatchObject({
      data: f.committed,
      scopeRevision: 6,
      latestRevision: 6,
      error: null,
    });
  });
  it("keeps a committed deletion successful when reload fails and permits bounded refresh retry", async () => {
    const f = fixture();
    await f.store.refresh();
    f.read.mockRejectedValueOnce(platformError("retry_later"));
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
    await f.store.settled();
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 5,
      latestRevision: 6,
      error: { code: "retry_later" },
      pending: [],
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).toHaveBeenCalledTimes(1);
    f.read.mockResolvedValue(f.committed);
    await f.store.refresh();
    expect(f.store.getSnapshot()).toMatchObject({
      data: f.committed,
      error: null,
    });
  });
  it("recovers the exact original intent after an uncertain outcome and a newer read", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.read).toHaveBeenCalledTimes(1);
    f.store.dispose();
    const recovered = fixture(f.storage);
    const newer = { ...recovered.committed, scopeRevision: 7 };
    recovered.read.mockResolvedValue(newer);
    await recovered.store.refresh();
    expect(recovered.store.getSnapshot().presentation?.pending).toEqual([]);
    const copy = recovered.store.getPendingIntent(f.intent.requestId)!;
    expect(copy).toEqual(f.intent);
    if (copy.command !== "history.delete") throw new Error("Deletion required");
    copy.baseline.history.name = "Changed copy";
    expect(recovered.store.getPendingIntent(f.intent.requestId)).toEqual(
      f.intent,
    );
    await expect(recovered.store.retry(f.intent.requestId)).resolves.toEqual(
      f.receipt,
    );
    expect(recovered.write.mock.calls[0]![1]).toEqual(f.command);
    expect(recovered.store.getSnapshot().data).toEqual(newer);
    expect(recovered.read).toHaveBeenCalledTimes(1);
    expect(recovered.journal.read()).toEqual([]);
  });
  it.each(["request", "budget", "history", "version", "revision"])(
    "retains uncertainty for wrong %s receipt and retries unchanged",
    async (kind) => {
      const f = fixture();
      await f.store.refresh();
      const bad = structuredClone(f.receipt);
      if (kind === "request") bad.requestId = id(999);
      if (kind === "budget") bad.deleted[0].budgetId = id(999);
      if (kind === "history") bad.deleted[0].id = id(999);
      if (kind === "version") bad.deleted[0].version++;
      if (kind === "revision") bad.scopeRevision++;
      f.write.mockResolvedValueOnce(bad);
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(f.journal.read()).toEqual([f.intent]);
      expect(f.read).toHaveBeenCalledTimes(1);
      f.read.mockResolvedValue(f.committed);
      await f.store.retry(f.intent.requestId);
      await f.store.settled();
      expect(f.write.mock.calls[1]![1]).toEqual(f.command);
      expect(f.journal.read()).toEqual([]);
    },
  );
  it("blocks every same-budget write while deletion is uncertain and refuses changed retries", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    for (const next of [f.edit, f.undo, { ...f.intent, requestId: id(999) }])
      await expect(f.store.mutate(next)).rejects.toMatchObject({
        code: "retry_later",
      });
    await expect(
      f.store.mutate({ ...f.intent, expectedScopeRevision: 6 }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.editWrite).not.toHaveBeenCalled();
  });
  it("blocks deletion while another flow edit has an uncertain outcome", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(f.store.mutate(f.edit)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.write).not.toHaveBeenCalled();
  });
  it.each(["denied", "version_conflict", "capability_unavailable"] as const)(
    "retires definitive %s without retrying or rebasing the intent",
    async (code) => {
      const f = fixture();
      await f.store.refresh();
      f.write.mockRejectedValue(platformError(code));
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({ code });
      expect(f.journal.read()).toEqual([]);
      expect(f.store.getSnapshot().pending).toEqual([]);
      await expect(f.store.retry(f.intent.requestId)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(f.read).toHaveBeenCalledTimes(1);
      if (code === "denied")
        expect(f.store.getSnapshot()).toMatchObject({
          permission: null,
          data: null,
          presentation: null,
        });
    },
  );
  it("fails unavailable dispatch before any remote write", async () => {
    const f = fixture(memoryStorage(), false);
    await f.store.refresh();
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.write).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([]);
  });
  it("ignores a dispatched reply after its lifetime ends and preserves its durable uncertain intent", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<HistoryDeletionResult>();
    f.write.mockReturnValue(gate.promise);
    const result = f.store.mutate(f.intent);
    const rejected = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
    f.lifetime.abort();
    gate.resolve(f.receipt);
    await rejected;
    expect(f.store.getSnapshot()).toMatchObject({
      closed: true,
      data: null,
      presentation: null,
    });
    expect(f.journal.read()).toEqual([f.intent]);
    expect(f.read).toHaveBeenCalledTimes(1);
  });
  it("revokes all visible state when the post-commit read reports access loss", async () => {
    const f = fixture();
    await f.store.refresh();
    f.read.mockRejectedValue(platformError("denied"));
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
    await f.store.settled();
    expect(f.store.getSnapshot()).toMatchObject({
      permission: null,
      data: null,
      presentation: null,
      error: { code: "denied" },
    });
    expect(f.store.getPendingIntent(f.intent.requestId)).toBeNull();
    expect(f.journal.read()).toEqual([]);
  });
});
