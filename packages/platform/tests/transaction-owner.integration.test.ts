import { afterEach, describe, expect, it, vi } from "vitest";
import {
  preferenceKey,
  transactionIntentCommand,
  type TransactionMutationResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { budgetId, context } from "./budget-occurrence-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { transactionOwnerFixture } from "./transaction-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(
  kind: "create" | "update" | "delete" = "update",
  storage = memoryStorage(),
  capability = true,
) {
  const values = transactionOwnerFixture(kind);
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateTransaction"]>(
    async () => values.receipt,
  );
  const edit = vi.fn<DataAdapter["mutateOccurrence"]>(async () => {
    throw platformError("version_conflict");
  });
  const resolve = vi.fn<DataAdapter["mutateResolution"]>(async () => {
    throw platformError("version_conflict");
  });
  const store = createBudgetOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    journal,
    initial: { budgetId, permission: "owner", scopeRevision: 4 },
    data: {
      readBudgetOccurrences: read,
      mutateOccurrence: edit,
      mutateResolution: resolve,
      ...(capability ? { mutateTransaction: write } : {}),
    },
  });
  cleanups.push(store.dispose);
  return {
    ...values,
    journal,
    lifetime,
    read,
    write,
    editWrite: edit,
    resolveWrite: resolve,
    store,
    storage,
  };
}

describe("transactions in the shared occurrence owner", () => {
  it.each(["create", "update", "delete"] as const)(
    "persists %s before dispatch and separates committed data from complete reads",
    async (kind) => {
      const f = fixture(kind);
      await f.store.refresh();
      const gate = deferredAuth<TransactionMutationResult>();
      f.write.mockImplementation(async (sentContext, command, options) => {
        expect(sentContext).toEqual(context);
        expect(options?.signal).toBeInstanceOf(AbortSignal);
        expect(f.journal.read()).toEqual([f.intent]);
        expect(command).toEqual(transactionIntentCommand(f.intent));
        expect(command).not.toHaveProperty("baseline");
        return gate.promise;
      });
      const pending = f.store.mutate(f.intent);
      expect(f.store.getSnapshot().pending).toMatchObject([
        { operation: f.intent.command, status: "saving" },
      ]);
      expect(f.store.getSnapshot().data).toEqual(f.initial);
      await expect(f.store.refresh()).rejects.toMatchObject({
        code: "retry_later",
      });
      gate.resolve(f.receipt);
      await expect(pending).resolves.toEqual(f.receipt);
      expect(f.store.getSnapshot()).toMatchObject({
        scopeRevision: 4,
        latestRevision: 5,
        pending: [],
      });
      expect(f.store.getSnapshot().data).toEqual(f.initial);
      expect(f.store.getSnapshot().presentation?.committed).toEqual([
        f.receipt,
      ]);
      expect(f.journal.read()).toEqual([]);
      f.read.mockResolvedValue(f.committed);
      await f.store.refresh();
      expect(f.store.getSnapshot().data).toEqual(f.committed);
      expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(f.editWrite).not.toHaveBeenCalled();
      expect(f.resolveWrite).not.toHaveBeenCalled();
    },
  );

  it.each(["create", "update", "delete"] as const)(
    "replays original %s after a lost reply and newer read",
    async (kind) => {
      const f = fixture(kind);
      await f.store.refresh();
      f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.journal.read()).toEqual([f.intent]);
      f.store.dispose();
      const restored = fixture(kind, f.storage);
      restored.read.mockResolvedValue(restored.committed);
      await restored.store.refresh();
      expect(restored.store.getSnapshot().pending).toMatchObject([
        { requestId: f.intent.requestId, status: "uncertain" },
      ]);
      expect(restored.store.getSnapshot().presentation?.pending).toEqual([]);
      await expect(restored.store.retry(f.intent.requestId)).resolves.toEqual(
        restored.receipt,
      );
      expect(restored.write.mock.calls[0]![1]).toEqual(
        transactionIntentCommand(f.intent),
      );
      expect(restored.store.getSnapshot().data).toEqual(restored.committed);
      expect(restored.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(restored.journal.read()).toEqual([]);
    },
  );

  it.each(["original date", "posting accounts"])(
    "keeps a mismatched %s receipt uncertain for exact recovery",
    async (mode) => {
      const f = fixture();
      await f.store.refresh();
      const bad = structuredClone(f.receipt);
      if (mode === "original date")
        bad.entities.find((row) => row.kind === "transaction")!.entity.date =
          "2026-01-02";
      else
        bad.entities.find((row) => row.kind === "account")!.entity.id =
          "00000000-0000-4000-8000-000000000099";
      f.write.mockResolvedValue(bad);
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(f.journal.read()).toEqual([f.intent]);
      f.write.mockResolvedValue(f.receipt);
      await expect(f.store.retry(f.intent.requestId)).resolves.toEqual(
        f.receipt,
      );
      expect(f.write.mock.calls[1]![1]).toEqual(f.write.mock.calls[0]![1]);
      expect(f.journal.read()).toEqual([]);
    },
  );

  it("blocks overlapping edits and resolutions while a transaction is uncertain", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(f.store.mutate(f.edit)).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(f.store.mutate(f.resolve)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.editWrite).not.toHaveBeenCalled();
    expect(f.resolveWrite).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledTimes(1);
  });

  it("rejects protected original payments before journaling or dispatch", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(
      f.store.mutate({
        ...f.intent,
        baseline: {
          ...f.intent.baseline,
          transaction: {
            ...f.intent.baseline.transaction,
            receiptId: f.intent.requestId,
          },
        },
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.write).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([]);
  });

  it("requires durable persistence and recovers after a storage failure", async () => {
    const f = fixture();
    await f.store.refresh();
    const put = vi.spyOn(f.journal, "put").mockImplementation(() => {
      throw new Error("Synthetic storage failure");
    });
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    expect(f.write).not.toHaveBeenCalled();
    put.mockRestore();
    f.store.recover();
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
  });

  it("removes denied data and retires unauthorized work", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("membership_required"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "membership_required",
    });
    expect(f.store.getSnapshot()).toMatchObject({
      permission: null,
      data: null,
      presentation: null,
      status: "denied",
    });
    expect(f.journal.read()).toEqual([]);
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "membership_required",
    });
  });

  it("retains the exact command on scope retirement and ignores its late reply", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<TransactionMutationResult>();
    f.write.mockReturnValue(gate.promise);
    const pending = f.store.mutate(f.intent);
    const rejected = expect(pending).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
    f.lifetime.abort();
    await rejected;
    gate.resolve(f.receipt);
    await f.store.settled();
    expect(f.store.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
      presentation: null,
      pending: [],
    });
    expect(f.journal.read()).toEqual([f.intent]);
  });

  it("preserves old journal keys and all command families with scoped recovery", () => {
    const f = fixture();
    for (const intent of [f.edit, f.resolve, f.intent]) f.journal.put(intent);
    const prefix = `essential-budget:occurrence-mutation:v1:${preferenceKey({ instance: context.instanceId, user: context.userId })}:${budgetId}:`;
    for (const intent of [f.edit, f.resolve, f.intent])
      expect(f.storage.getItem(prefix + intent.requestId)).not.toBeNull();
    const restored = fixture("update", f.storage);
    expect(restored.journal.read()).toEqual([f.edit, f.resolve, f.intent]);
    expect(
      createBrowserOccurrenceJournal(
        f.storage,
        { instance: context.instanceId, user: "another" },
        budgetId,
      ).read(),
    ).toEqual([]);
    const original = f.storage.getItem(prefix + f.intent.requestId);
    expect(() =>
      f.journal.put({ ...f.intent, expectedFlowVersion: 0 }),
    ).toThrow();
    expect(f.storage.getItem(prefix + f.intent.requestId)).toBe(original);
  });

  it("reports an unavailable transaction capability without retaining a request", async () => {
    const f = fixture("update", undefined, false);
    await f.store.refresh();
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
  });
});
