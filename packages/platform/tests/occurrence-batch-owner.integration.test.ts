import { afterEach, describe, expect, it, vi } from "vitest";
import {
  occurrenceBatchIntentCommand,
  presentBudgetOccurrences,
  preferenceKey,
  type OccurrenceBatchResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetOccurrenceCollection } from "../src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { occurrenceBatchOwnerFixture } from "./occurrence-batch-owner-fixture.js";
import { occurrenceMoveOwnerFixture } from "./occurrence-move-owner-fixture.js";
import { budgetId, context } from "./budget-occurrence-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
function fixture(storage = memoryStorage(), available = true) {
  const values = occurrenceBatchOwnerFixture();
  const journal = createBrowserOccurrenceJournal(
    storage,
    { instance: context.instanceId, user: context.userId },
    budgetId,
  );
  const lifetime = new AbortController();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(
    async () => values.initial,
  );
  const write = vi.fn<DataAdapter["mutateOccurrenceBatch"]>(
    async () => values.receipt,
  );
  const editWrite = vi.fn<DataAdapter["mutateOccurrence"]>(async () => {
    throw platformError("transport_outcome_unknown");
  });
  const store = createBudgetOccurrenceCollection({
    context,
    lifetime: lifetime.signal,
    journal,
    initial: { budgetId, permission: "owner", scopeRevision: 4 },
    data: {
      readBudgetOccurrences: read,
      mutateOccurrence: editWrite,
      ...(available ? { mutateOccurrenceBatch: write } : {}),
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

describe("grouped planning batch ownership and durable recovery", () => {
  it("journals the entire original batch before dispatch and publishes one complete receipt", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<OccurrenceBatchResult>();
    const committedSizes: number[] = [];
    const stop = f.store.subscribe(() => {
      const rows = f.store.getSnapshot().presentation?.committed;
      if (rows?.length) committedSizes.push(rows[0]!.entities.length);
    });
    cleanups.push(stop);
    f.write.mockImplementation(async (sentContext, command, options) => {
      expect(sentContext).toEqual(context);
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      expect(f.journal.read()).toEqual([f.intent]);
      expect(command).toEqual(f.command);
      expect(command).not.toHaveProperty("baseline");
      expect(command).not.toHaveProperty("planner");
      return gate.promise;
    });
    const pending = f.store.mutate(f.intent);
    expect(f.store.getSnapshot().pending).toMatchObject([
      {
        operation: "occurrence.batchUpdate",
        resource: `budget:${budgetId}`,
        status: "saving",
      },
    ]);
    const optimistic = presentBudgetOccurrences(
      f.store.getSnapshot().presentation!,
      window,
    );
    expect(
      optimistic.openOccurrences.filter((row) =>
        ["2026-02-10", "2026-02-11"].includes(row.payOnDate),
      ),
    ).toHaveLength(2);
    expect(
      optimistic.openOccurrences
        .filter(
          (row) =>
            row.position === 1 &&
            ["2026-02-10", "2026-02-11"].includes(row.payOnDate),
        )
        .map((row) => ({ date: row.payOnDate, amount: row.plannedAmount })),
    ).toEqual([
      { date: "2026-02-10", amount: -200 },
      { date: "2026-02-11", amount: -300 },
    ]);
    expect(optimistic.accounts).toEqual(f.initial.accounts);
    expect(f.store.getSnapshot().data).toEqual(f.initial);
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    gate.resolve(f.receipt);
    await expect(pending).resolves.toEqual(f.receipt);
    expect(committedSizes.length).toBeGreaterThan(0);
    expect(new Set(committedSizes)).toEqual(new Set([4]));
    expect(f.store.getSnapshot().presentation?.committed).toEqual([f.receipt]);
    expect(f.store.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      latestRevision: 5,
      pending: [],
    });
    expect(f.journal.read()).toEqual([]);
    f.read.mockResolvedValue(f.committed);
    await f.store.refresh();
    expect(f.store.getSnapshot().data).toEqual(f.committed);
    expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
  });
  it("recovers the original semantic context and retries unchanged after a newer read removes originals", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.store.dispose();
    const restored = fixture(f.storage);
    const newer = {
      ...restored.initial,
      scopeRevision: 6,
      flows: [],
      changes: [],
      openTransactions: [],
    };
    restored.read.mockResolvedValue(newer);
    await restored.store.refresh();
    expect(restored.journal.read()[0]!.command).toBe("occurrence.batchUpdate");
    expect(restored.journal.read()[0]).toEqual(f.intent);
    expect(restored.store.getSnapshot().presentation?.pending).toEqual([]);
    expect(restored.store.getPendingIntent(f.intent.requestId)).toEqual(
      f.intent,
    );
    await expect(restored.store.retry(f.intent.requestId)).resolves.toEqual(
      restored.receipt,
    );
    expect(restored.write.mock.calls[0]![1]).toEqual(
      occurrenceBatchIntentCommand(f.intent),
    );
    expect(restored.store.getSnapshot().data).toEqual(newer);
    expect(restored.store.getSnapshot().presentation?.committed).toEqual([]);
    expect(restored.journal.read()).toEqual([]);
    expect(restored.store.getPendingIntent(f.intent.requestId)).toBeNull();
  });
  it("returns independent original recovery context without allowing journal mutation", async () => {
    const f = fixture();
    await f.store.refresh();
    expect(f.store.getPendingIntent(id(999))).toBeNull();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const copy = f.store.getPendingIntent(f.intent.requestId)!;
    expect(copy.command).toBe("occurrence.batchUpdate");
    if (copy.command !== "occurrence.batchUpdate")
      throw new Error("Batch required");
    copy.changes[0]!.patch.sortOrder = { operation: "set", value: "99" };
    copy.baseline.flows[0]!.name = "Changed copy";
    copy.baseline.changes[0]!.name = "Changed original copy";
    expect(f.store.getPendingIntent(f.intent.requestId)).toEqual(f.intent);
    expect(f.journal.read()).toEqual([f.intent]);
    f.store.dispose();
    expect(f.store.getPendingIntent(f.intent.requestId)).toBeNull();
  });
  it.each(["partial", "parent", "existing ID", "override"])(
    "keeps a mismatched %s receipt wholly uncertain",
    async (kind) => {
      const f = fixture();
      await f.store.refresh();
      const bad = structuredClone(f.receipt);
      if (kind === "partial")
        bad.entities = bad.entities.filter(
          (row) =>
            (row.kind === "flow" ? row.entity.id : row.entity.flowId) !==
            id(51),
        );
      if (kind === "parent")
        bad.entities.find((row) => row.kind === "flow")!.entity.name = "Forged";
      const change = bad.entities.find(
        (row) => row.kind === "occurrence-change" && row.entity.id === id(70),
      )!;
      if (kind === "existing ID") change.entity.id = id(999);
      if (kind === "override")
        Object.assign(change.entity, { description: "Forged" });
      f.write.mockResolvedValue(bad);
      await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.store.getSnapshot().presentation?.committed).toEqual([]);
      expect(f.store.getSnapshot().data).toEqual(f.initial);
      expect(f.journal.read()).toEqual([f.intent]);
      f.write.mockResolvedValue(f.receipt);
      await expect(f.store.retry(f.intent.requestId)).resolves.toEqual(
        f.receipt,
      );
      expect(f.write.mock.calls[1]![1]).toEqual(f.write.mock.calls[0]![1]);
    },
  );
  it("blocks overlapping and unrelated same-budget occurrence families before journaling", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValue(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    for (const other of [
      f.edit,
      f.resolve,
      f.transaction,
      f.unrelatedEdit,
      { ...f.intent, requestId: id(999) },
    ])
      await expect(f.store.mutate(other)).rejects.toMatchObject({
        code: "retry_later",
      });
    expect(f.journal.read()).toEqual([f.intent]);
    expect(f.editWrite).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledTimes(1);
  });
  it("blocks a batch while an unrelated same-budget edit remains uncertain", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(f.store.mutate(f.unrelatedEdit)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.write).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([f.unrelatedEdit]);
  });
  it("rejects changed retries and requires explicit review after a definitive conflict", async () => {
    const f = fixture();
    await f.store.refresh();
    f.write.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const changed = structuredClone(f.intent);
    changed.changes[0]!.patch.sortOrder = { operation: "set", value: "9" };
    await expect(f.store.mutate(changed)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.journal.read()).toEqual([f.intent]);
    f.write.mockRejectedValue(platformError("version_conflict"));
    await expect(f.store.retry(f.intent.requestId)).rejects.toMatchObject({
      code: "version_conflict",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.store.getSnapshot().presentation?.pending).toEqual([]);
    expect(f.write).toHaveBeenCalledTimes(2);
  });
  it("refuses malformed originals and storage failure before any dispatch", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(
      f.store.mutate({
        ...f.intent,
        baseline: { ...f.intent.baseline, flows: [] },
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    const put = vi.spyOn(f.journal, "put").mockImplementation(() => {
      throw new Error("Synthetic storage failure");
    });
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.write).not.toHaveBeenCalled();
    put.mockRestore();
    f.store.recover();
    await expect(f.store.mutate(f.intent)).resolves.toEqual(f.receipt);
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "retires all presentation and journal state after definitive %s",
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
      expect(f.store.getPendingIntent(f.intent.requestId)).toBeNull();
    },
  );
  it("preserves original recovery intent on scope retirement and ignores a late receipt", async () => {
    const f = fixture();
    await f.store.refresh();
    const gate = deferredAuth<OccurrenceBatchResult>();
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
  it("keeps v1 journal keys and earlier command families compatible and user-isolated", () => {
    const f = fixture();
    const oldMove = {
      ...occurrenceMoveOwnerFixture().intent,
      requestId: id(888),
    };
    const intents = [f.edit, f.resolve, f.transaction, oldMove, f.intent];
    for (const intent of intents) f.journal.put(intent);
    expect(fixture(f.storage).journal.read()).toEqual(intents);
    const prefix = `essential-budget:occurrence-mutation:v1:${preferenceKey({ instance: context.instanceId, user: context.userId })}:${budgetId}:`;
    expect(JSON.parse(f.storage.getItem(prefix + f.intent.requestId)!)).toEqual(
      f.intent,
    );
    expect(
      createBrowserOccurrenceJournal(
        f.storage,
        { instance: context.instanceId, user: "another" },
        budgetId,
      ).read(),
    ).toEqual([]);
  });
  it("cleans an unavailable batch capability without transport", async () => {
    const f = fixture(undefined, false);
    await f.store.refresh();
    await expect(f.store.mutate(f.intent)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.journal.read()).toEqual([]);
    expect(f.write).not.toHaveBeenCalled();
  });
});
