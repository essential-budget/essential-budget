import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolutionIntentCommand,
  resolutionMutationIntent,
  preferenceKey,
  type ResolutionMutationResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { context, budgetId } from "./budget-occurrence-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  resolutionOwnerFixture,
  resolutionId,
} from "./resolution-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(storage = memoryStorage(), capability = true) {
  const values = resolutionOwnerFixture();
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateResolution"]>(
    async (_context, command) =>
      command.command === "occurrence.unresolve"
        ? values.undoReceipt
        : values.receipt,
  );
  const edit = vi.fn<DataAdapter["mutateOccurrence"]>(async () => {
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
      ...(capability ? { mutateResolution: write } : {}),
    },
  });
  cleanups.push(store.dispose);
  return {
    ...values,
    journal,
    storage,
    lifetime,
    read,
    write,
    editWrite: edit,
    store,
  };
}

describe("resolution in the shared occurrence owner", () => {
  it("persists before dispatch, strips internal context and keeps the read cursor separate", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<ResolutionMutationResult>();
    f.write.mockImplementation(async (_context, command) => {
      expect(f.journal.read()).toEqual([f.intent]);
      expect(command).toEqual(resolutionIntentCommand(f.intent));
      expect(command).not.toHaveProperty("baseline");
      return gate.promise;
    });
    const pending = f.store.mutate(f.intent);
    expect(f.store.getSnapshot().pending).toMatchObject([
      { operation: "occurrence.resolve", status: "saving" },
    ]);
    expect(f.store.getSnapshot().data?.history).toEqual([]);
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
    expect(f.store.getSnapshot().presentation?.committed).toEqual([f.receipt]);
    expect(f.store.getSnapshot().data?.history).toEqual([]);
    expect(f.journal.read()).toEqual([]);
    f.read.mockResolvedValue(f.closed);
    await f.store.refresh();
    expect(f.store.getSnapshot().scopeRevision).toBe(5);
    expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
    f.write.mockResolvedValue(f.undoReceipt);
    await expect(f.store.mutate(f.undo)).resolves.toEqual(f.undoReceipt);
    expect(f.write.mock.calls[1]![1]).toEqual(resolutionIntentCommand(f.undo));
    expect(f.store.getSnapshot().data?.history).toEqual(f.closed.history);
    expect(f.store.getSnapshot().latestRevision).toBe(6);
  });

  it("dispatches skip through resolution and preserves existing payment balances", async () => {
    const f = fixture();
    await f.store.refresh();
    const skip = resolutionMutationIntent(
      {
        command: "occurrence.skip",
        requestId: f.intent.requestId,
        budgetId: f.intent.budgetId,
        flowId: f.intent.flowId,
        scheduleId: f.intent.scheduleId,
        position: f.intent.position,
        expectedFlowVersion: f.intent.expectedFlowVersion,
      },
      f.intent.baseline,
    );
    const receipt = structuredClone(f.receipt);
    const history = receipt.entities.find(
      (row) => row.kind === "history",
    )!.entity;
    history.status = "deleted";
    history.paidDate = null;
    const schedule = receipt.entities.find((row) => row.kind === "flow")!.entity
      .schedules[0]!;
    schedule.resolvedPositions = [];
    schedule.deletedPositions = [1];
    f.write.mockResolvedValue(receipt);
    await expect(f.store.mutate(skip)).resolves.toEqual(receipt);
    expect(f.write.mock.calls[0]![1]).toEqual(resolutionIntentCommand(skip));
    expect(f.store.getSnapshot().data?.accounts).toEqual(f.initial.accounts);
    expect(f.store.getSnapshot().presentation?.committed).toEqual([receipt]);
    expect(f.journal.read()).toEqual([]);
  });

  it.each(["response lost", "missing payment"])(
    "retains exact intent for %s and recovers after a newer read",
    async (mode) => {
      const f = fixture();
      await f.store.refresh();
      if (mode === "response lost")
        f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
      else {
        const bad = structuredClone(f.receipt);
        bad.entities = bad.entities.filter((row) => row.kind !== "transaction");
        bad.entities.find(
          (row) => row.kind === "history",
        )!.entity.transactionIds = [];
        f.write.mockResolvedValue(bad);
      }
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.journal.read()).toEqual([f.intent]);
      f.store.dispose();
      const recovered = fixture(f.storage);
      recovered.read.mockResolvedValue(recovered.closed);
      await recovered.store.refresh();
      expect(recovered.store.getSnapshot().pending).toMatchObject([
        { requestId: f.intent.requestId, status: "uncertain" },
      ]);
      expect(recovered.store.getSnapshot().presentation?.pending).toEqual([]);
      await expect(recovered.store.retry(f.intent.requestId)).resolves.toEqual(
        recovered.receipt,
      );
      expect(recovered.write.mock.calls[0]![1]).toEqual(
        resolutionIntentCommand(f.intent),
      );
      expect(recovered.journal.read()).toEqual([]);
      expect(recovered.store.getSnapshot().data).toEqual(recovered.closed);
      expect(recovered.store.getSnapshot().presentation?.committed).toEqual([]);
    },
  );

  it("replays undo with original archived payments after the current read has no history", async () => {
    const f = fixture();
    f.journal.put(f.undo);
    f.store.dispose();
    const recovered = fixture(f.storage);
    recovered.read.mockResolvedValue(recovered.reopened);
    await recovered.store.refresh();
    expect(recovered.store.getSnapshot().data?.history).toEqual([]);
    await expect(recovered.store.retry(f.undo.requestId)).resolves.toEqual(
      recovered.undoReceipt,
    );
    expect(recovered.write.mock.calls[0]![1]).toEqual(
      resolutionIntentCommand(f.undo),
    );
    expect(recovered.store.getSnapshot().data).toEqual(recovered.reopened);
    expect(recovered.journal.read()).toEqual([]);
  });

  it("blocks conflicting edit and resolution intents on the same parent flow", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(f.store.mutate(f.edit)).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(
      f.store.mutate({
        ...f.intent,
        requestId: resolutionId(94),
        scheduleId: resolutionId(61),
        baseline: { history: null, transactions: [] },
      }),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.editWrite).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledTimes(1);
  });

  it("refuses incomplete undo context before journaling or dispatch", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(
      f.store.mutate({
        ...f.undo,
        baseline: { ...f.undo.baseline, transactions: [] },
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.write).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([]);
  });

  it("refuses transport when persistence fails and recovers through the shared journal", async () => {
    const f = fixture();
    await f.store.refresh();
    const put = vi.spyOn(f.journal, "put").mockImplementation(() => {
      throw new Error("Synthetic storage failure");
    });
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.write).not.toHaveBeenCalled();
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    put.mockRestore();
    f.store.recover();
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
  });

  it("retires denied work and removes the financial display", async () => {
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

  it("retires a held resolution without erasing its exact recovery command", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<ResolutionMutationResult>();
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

  it("preserves old journal keys and isolates context while retaining both command families", () => {
    const f = fixture();
    f.journal.put(f.edit);
    f.journal.put(f.undo);
    const prefix = `essential-budget:occurrence-mutation:v1:${preferenceKey({ instance: context.instanceId, user: context.userId })}:${budgetId}:`;
    expect(f.storage.getItem(prefix + f.edit.requestId)).not.toBeNull();
    expect(f.storage.getItem(prefix + f.undo.requestId)).not.toBeNull();
    const restored = fixture(f.storage);
    expect(restored.journal.read()).toEqual([f.edit, f.undo]);
    const original = f.storage.getItem(prefix + f.undo.requestId);
    expect(() =>
      f.journal.put({
        ...f.undo,
        baseline: { ...f.undo.baseline, transactions: [] },
      }),
    ).toThrow();
    expect(f.storage.getItem(prefix + f.undo.requestId)).toBe(original);
    expect(
      createBrowserOccurrenceJournal(
        f.storage,
        { instance: context.instanceId, user: "another" },
        budgetId,
      ).read(),
    ).toEqual([]);
  });

  it("reports an unavailable resolution capability without sending or retaining a request", async () => {
    const f = fixture(undefined, false);
    await f.store.refresh();
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
  });
});
