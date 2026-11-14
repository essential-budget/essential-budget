import { afterEach, describe, expect, it, vi } from "vitest";
import {
  presentBudgetOccurrences,
  type BudgetOccurrences,
  type FlowAccountReplacementResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { flowAccountOwnerFixture } from "./flow-account-owner-fixture.js";
import { budgetId, context } from "./budget-occurrence-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(storage = memoryStorage(), available = true, empty = false) {
  const values = flowAccountOwnerFixture(empty);
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateFlowAccountReplacement"]>(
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
      ...(available ? { mutateFlowAccountReplacement: write } : {}),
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

describe("durable bulk flow account replacement owner", () => {
  it("journals the complete original parent set, sends only the command and reloads complete canonical state", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<FlowAccountReplacementResult>();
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
        operation: "flow.replaceAccount",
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
    expect(shown.history).toEqual(f.initial.history);
    expect(shown.openOccurrences).toHaveLength(1);
    expect(shown.accounts).toEqual(f.committed.accounts);
    expect(shown.flows).toEqual(f.committed.flows);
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
  it("reloads a committed zero-parent result without fabricating rows or losing its revision", async () => {
    const f = fixture(memoryStorage(), true, true);
    await f.store.refresh();
    const full = deferredAuth<BudgetOccurrences>();
    f.read.mockReturnValue(full.promise);
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 5,
      latestRevision: 6,
      refreshing: true,
      pending: [],
    });
    expect(f.store.getSnapshot().data).toEqual(f.initial);
    expect(f.store.getSnapshot().presentation?.committed).toEqual([f.receipt]);
    expect(f.journal.read()).toEqual([]);
    full.resolve(f.committed);
    await f.store.settled();
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.store.getSnapshot()).toMatchObject({
      data: f.committed,
      scopeRevision: 6,
      latestRevision: 6,
    });
    expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
  });
  it("replaces a read invalidated by a concurrent committed replacement before declaring reload settled", async () => {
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
  it("keeps a committed replacement successful when reload fails and permits bounded refresh retry", async () => {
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
    if (copy.command !== "flow.replaceAccount")
      throw new Error("Replacement required");
    copy.baseline.flows[0]!.name = "Changed copy";
    copy.baseline.accounts[0]!.balance = -1;
    copy.baseline.transactions[0]!.amount = 1;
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
  it.each([
    "request",
    "budget",
    "parent",
    "version",
    "revision",
    "count",
    "account",
    "missing-accounts",
    "unrelated-account",
    "schedule",
    "name",
  ])(
    "retains uncertainty for wrong %s receipt and retries unchanged",
    async (kind) => {
      const f = fixture();
      await f.store.refresh();
      const bad = structuredClone(f.receipt);
      const flow = bad.entities.find((row) => row.kind === "flow")!.entity;
      if (kind === "request") bad.requestId = id(999);
      if (kind === "budget") flow.budgetId = id(999);
      if (kind === "parent") flow.id = id(999);
      if (kind === "version") flow.version++;
      if (kind === "revision") bad.scopeRevision++;
      if (kind === "account") flow.accountId = id(999);
      if (kind === "missing-accounts")
        bad.entities = bad.entities.filter((row) => row.kind !== "account");
      if (kind === "unrelated-account")
        bad.entities.find((row) => row.kind === "account")!.entity.id = id(999);
      if (kind === "schedule") flow.schedules[0]!.amount++;
      if (kind === "name") flow.name = "Synthetic unrelated change";
      if (kind === "count") {
        bad.updatedCount = 1;
        bad.entities.pop();
      }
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
  it("blocks every same-budget write while replacement is uncertain and refuses changed retries", async () => {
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
  it("blocks replacement while another flow edit has an uncertain outcome", async () => {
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
    const gate = deferredAuth<FlowAccountReplacementResult>();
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
