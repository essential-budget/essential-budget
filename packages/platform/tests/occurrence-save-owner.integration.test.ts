import { afterEach, describe, expect, it, vi } from "vitest";
import {
  occurrenceSaveIntentCommand,
  preferenceKey,
  type OccurrenceSaveResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { budgetId, context } from "./budget-occurrence-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { occurrenceSaveOwnerFixture } from "./occurrence-save-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(reset = false, storage = memoryStorage(), available = true) {
  const values = occurrenceSaveOwnerFixture(reset);
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateOccurrenceSave"]>(
    async () => values.receipt,
  );
  const edit = vi.fn<DataAdapter["mutateOccurrence"]>(async () => {
    throw platformError("version_conflict");
  });
  const resolve = vi.fn<DataAdapter["mutateResolution"]>(async () => {
    throw platformError("version_conflict");
  });
  const transaction = vi.fn<DataAdapter["mutateTransaction"]>(async () => {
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
      mutateTransaction: transaction,
      ...(available ? { mutateOccurrenceSave: write } : {}),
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
    transactionWrite: transaction,
    store,
    storage,
  };
}

describe("combined Save in the shared financial owner", () => {
  it.each([false, true])(
    "persists the whole Save before dispatch and separates complete reads, reset=%s",
    async (reset) => {
      const f = fixture(reset);
      await f.store.refresh();
      const gate = deferredAuth<OccurrenceSaveResult>();
      f.write.mockImplementation(async (sentContext, command, options) => {
        expect(sentContext).toEqual(context);
        expect(options?.signal).toBeInstanceOf(AbortSignal);
        expect(f.journal.read()).toEqual([f.intent]);
        expect(command).toEqual(occurrenceSaveIntentCommand(f.intent));
        expect(command).not.toHaveProperty("baseline");
        return gate.promise;
      });
      const pending = f.store.mutate(f.intent);
      expect(f.store.getSnapshot().pending).toMatchObject([
        { operation: "occurrence.save", status: "saving" },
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
      for (const old of [f.editWrite, f.resolveWrite, f.transactionWrite])
        expect(old).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    "replays the original whole Save after a lost reply and newer read removes originals, reset=%s",
    async (reset) => {
      const f = fixture(reset);
      await f.store.refresh();
      f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.journal.read()).toEqual([f.intent]);
      f.store.dispose();
      const restored = fixture(reset, f.storage);
      restored.read.mockResolvedValue(restored.committed);
      await restored.store.refresh();
      expect(restored.store.getSnapshot().pending).toMatchObject([
        { requestId: f.intent.requestId, status: "uncertain" },
      ]);
      expect(restored.store.getSnapshot().presentation?.pending).toEqual([]);
      expect(
        restored.committed.openTransactions.some((row) => row.id === id(81)),
      ).toBe(false);
      await expect(restored.store.retry(f.intent.requestId)).resolves.toEqual(
        restored.receipt,
      );
      expect(restored.write.mock.calls[0]![1]).toEqual(
        occurrenceSaveIntentCommand(f.intent),
      );
      expect(restored.store.getSnapshot().data).toEqual(restored.committed);
      expect(restored.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(restored.journal.read()).toEqual([]);
    },
  );
  it.each(["original value", "account membership", "creation mapping"])(
    "keeps a mismatched %s uncertain for unchanged retry",
    async (kind) => {
      const f = fixture();
      await f.store.refresh();
      const bad = structuredClone(f.receipt);
      if (kind === "original value")
        bad.entities
          .filter((row) => row.kind === "transaction")
          .find((row) => row.entity.id === id(80))!.entity.description =
          "Unexpected";
      else if (kind === "account membership")
        bad.entities.find((row) => row.kind === "account")!.entity.id = id(999);
      else bad.created[0]!.operationId = id(999);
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
  it("blocks every older family on the same parent while the combined Save is uncertain", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    for (const intent of [f.edit, f.resolve, f.transaction])
      await expect(f.store.mutate(intent)).rejects.toMatchObject({
        code: "retry_later",
      });
    for (const old of [f.editWrite, f.resolveWrite, f.transactionWrite])
      expect(old).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledTimes(1);
  });
  it("refuses protected originals before journaling and recovers a storage failure before dispatch", async () => {
    const f = fixture();
    await f.store.refresh();
    const protectedIntent = structuredClone(f.intent);
    protectedIntent.baseline.transactions[0]!.receiptId = id(999);
    await expect(f.store.mutate(protectedIntent)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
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
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "retires data and original intent after definitive %s",
    async (code) => {
      const f = fixture();
      await f.store.refresh();
      f.write.mockRejectedValue(platformError(code));
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({ code });
      expect(f.store.getSnapshot()).toMatchObject({
        permission: null,
        data: null,
        presentation: null,
        status: "denied",
      });
      expect(f.journal.read()).toEqual([]);
      await expect(f.store.refresh()).rejects.toMatchObject({ code });
    },
  );
  it("retains exact original intent on scope retirement and ignores a late committed reply", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<OccurrenceSaveResult>();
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
    expect(f.write.mock.calls[0]![2]?.signal?.aborted).toBe(true);
  });
  it("keeps original v1 keys and all command families isolated by user", () => {
    const f = fixture();
    const intents = [f.edit, f.resolve, f.transaction, f.intent];
    for (const intent of intents) f.journal.put(intent);
    const prefix = `essential-budget:occurrence-mutation:v1:${preferenceKey({ instance: context.instanceId, user: context.userId })}:${budgetId}:`;
    for (const intent of intents)
      expect(f.storage.getItem(prefix + intent.requestId)).not.toBeNull();
    const restored = fixture(false, f.storage);
    expect(restored.journal.read()).toEqual(intents);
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
  it("cleans a definitively unavailable capability without transport", async () => {
    const f = fixture(false, undefined, false);
    await f.store.refresh();
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
  });
});
