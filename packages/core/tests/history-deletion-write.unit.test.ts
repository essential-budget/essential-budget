import { describe, expect, it } from "vitest";
import {
  historyDeletionIntentSchema,
  historyDeletionResultSchema,
} from "../src/history-deletion.js";
import {
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
  matchesOccurrenceWrite,
} from "../src/occurrence-write.js";
import {
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
} from "../src/occurrence-intent.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
} from "../src/occurrence-state.js";
import {
  presentBudgetOccurrences,
  presentBudgetReportOccurrences,
  presentBudgetReportForecast,
} from "../src/occurrence-presentation.js";
import { snapshot, history, window } from "./budget-occurrences-fixture.js";
import { id, freeze } from "./fixtures.js";

function fixture(status: "resolved" | "deleted" = "resolved", marker = true) {
  const data = snapshot();
  data.permission = "edit";
  const original = { ...history(), status, transactionIds: [] };
  if (status === "deleted") original.paidDate = null;
  data.history = [original];
  if (marker)
    data.flows[0]!.schedules[0]![
      status === "resolved" ? "resolvedPositions" : "deletedPositions"
    ] = [1];
  const intent = historyDeletionIntentSchema.parse({
    command: "history.delete",
    requestId: id(100),
    budgetId: data.budgetId,
    historyId: original.id,
    expectedVersion: 1,
    expectedScopeRevision: data.scopeRevision,
    baseline: { history: original, transactions: [] },
  });
  const receipt = historyDeletionResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: data.scopeRevision + 1,
    entities: [],
    deleted: [
      { kind: "history", id: original.id, budgetId: data.budgetId, version: 2 },
    ],
  });
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: data.budgetId,
      permission: "edit",
      scopeRevision: data.scopeRevision,
    }),
    data,
  );
  return { data, intent, receipt, state };
}

describe("History deletion in shared financial state", () => {
  it("retains strict original intent and correlates only its exact tombstone", () => {
    const f = fixture();
    expect(occurrenceWriteIntentSchema.parse(f.intent)).toEqual(f.intent);
    expect(occurrenceWriteResultSchema.parse(f.receipt)).toEqual(f.receipt);
    expect(matchesOccurrenceWrite(f.intent, f.receipt)).toBe(true);
    expect(
      matchesOccurrenceWrite(f.intent, { ...f.receipt, scopeRevision: 99 }),
    ).toBe(false);
    expect(occurrenceMutationResource(f.intent)).toBe(
      `budget:${f.data.budgetId}`,
    );
    const other = { budgetId: f.data.budgetId, flowId: id(999) };
    expect(occurrenceMutationsOverlap(f.intent, other)).toBe(true);
    expect(occurrenceMutationsOverlap(other, f.intent)).toBe(true);
    expect(occurrenceMutationsOverlap(f.intent, f.intent)).toBe(true);
    expect(
      occurrenceMutationsOverlap(f.intent, { ...other, budgetId: id(999) }),
    ).toBe(false);
  });
  it.each(["saving", "uncertain"] as const)(
    "retains %s original context without deleting uncommitted History",
    (status) => {
      const f = fixture();
      const view = optimisticOccurrenceRows(f.state, [
        { command: f.intent, status },
      ])[0]!;
      expect(view.pending).toEqual([{ command: f.intent, status }]);
      expect(presentBudgetOccurrences(view, window).history).toEqual(
        f.data.history,
      );
      expect(view.data).toEqual(f.data);
      expect(Object.isFrozen(view.pending[0]!.command.baseline)).toBe(true);
    },
  );
  it("hides pending writes from a viewer without changing recorded History", () => {
    const f = fixture();
    const state = applyOccurrenceRead(f.state, {
      ...f.data,
      permission: "view",
    });
    const view = optimisticOccurrenceRows(state, [
      { command: f.intent, status: "uncertain" },
    ])[0]!;
    expect(view.pending).toEqual([]);
    expect(presentBudgetOccurrences(view, window).history).toEqual(
      f.data.history,
    );
  });
  it.each(["revision", "missing", "changed"])(
    "suppresses pending context after %s original changes",
    (kind) => {
      const f = fixture();
      const data = structuredClone(f.data);
      if (kind === "revision") data.scopeRevision++;
      if (kind === "missing") {
        data.history = [];
        data.flows = [];
      }
      if (kind === "changed") data.history[0]!.name = "Changed archive";
      const view = optimisticOccurrenceRows(
        applyOccurrenceRead(f.state, data),
        [{ command: f.intent, status: "uncertain" }],
      )[0]!;
      expect(view.pending).toEqual([]);
    },
  );
  it.each(["resolved", "deleted"] as const)(
    "preserves %s closure with an existing marker or prior timing reset",
    (status) => {
      for (const marker of [true, false]) {
        const f = fixture(status, marker);
        const committed = applyOccurrenceReceipt(f.state, freeze(f.receipt));
        const view = optimisticOccurrenceRows(committed, [
          { command: f.intent, status: "uncertain" },
        ])[0]!;
        expect(view.pending).toEqual([]);
        expect(committed.rows).toBe(f.state.rows);
        expect(applyOccurrenceReceipt(committed, f.receipt)).toBe(committed);
        expect(() =>
          applyOccurrenceReceipt(committed, {
            ...f.receipt,
            deleted: [{ ...f.receipt.deleted[0], version: 3 }],
          }),
        ).toThrow("invalid_input");
        const shown = presentBudgetOccurrences(freeze(view), window);
        expect(shown.history).toEqual([]);
        expect(
          shown.openOccurrences.some(
            (row) =>
              row.scheduleId === f.intent.baseline.history.scheduleId &&
              row.position === 1,
          ),
        ).toBe(false);
        expect(shown.accounts).toEqual(f.data.accounts);
        expect(shown.flows).toEqual(f.data.flows);
        expect(shown.readRevision).toBe(7);
        expect(shown.latestRevision).toBe(8);
        expect(
          presentBudgetReportOccurrences(
            view,
            { start: "2026-01-01", end: "2026-01-31" },
            "en-US",
          ).history,
        ).toEqual([]);
        expect(
          presentBudgetReportForecast(view, "2026-01-31", "en-US").history,
        ).toEqual([]);
        expect(view.data.history).toEqual(f.data.history);
      }
    },
  );
  it("keeps an unrelated schedule open while the removed ordinal stays closed", () => {
    const f = fixture();
    f.data.flows[0]!.schedules.push({
      ...f.data.flows[0]!.schedules[0]!,
      id: id(333),
      resolvedPositions: [],
      deletedPositions: [],
    });
    const state = applyOccurrenceReceipt(
      applyOccurrenceRead(f.state, f.data),
      f.receipt,
    );
    const shown = presentBudgetOccurrences(
      optimisticOccurrenceRows(state, [])[0]!,
      window,
    );
    expect(
      shown.openOccurrences.some(
        (row) => row.scheduleId === id(333) && row.position === 1,
      ),
    ).toBe(true);
    expect(
      shown.openOccurrences.some(
        (row) =>
          row.scheduleId === f.intent.baseline.history.scheduleId &&
          row.position === 1,
      ),
    ).toBe(false);
    expect(shown.flows).toEqual(f.data.flows);
  });
  it("accepts detached parents without manufacturing their current rows", () => {
    const f = fixture();
    const data = { ...f.data, flows: [], accounts: [], categories: [] };
    data.history = data.history.map((row) => ({
      ...row,
      flowId: null,
      accountId: null,
      categoryId: null,
    }));
    const state = applyOccurrenceReceipt(
      applyOccurrenceRead(f.state, data),
      f.receipt,
    );
    const shown = presentBudgetOccurrences(
      optimisticOccurrenceRows(state, [])[0]!,
      window,
    );
    expect(shown.history).toEqual([]);
    expect(shown.openOccurrences).toEqual([]);
    expect(shown.flows).toEqual([]);
  });
  it("refuses foreign tombstones before trusting their newer revision", () => {
    const f = fixture();
    expect(() =>
      applyOccurrenceReceipt(f.state, {
        ...f.receipt,
        deleted: [{ ...f.receipt.deleted[0], budgetId: id(999) }],
      }),
    ).toThrow("invalid_input");
  });
  it("clears receipt overlays only through a complete newer read and ignores old replay", () => {
    const f = fixture();
    const data = structuredClone(f.data);
    data.scopeRevision = 9;
    data.history = [];
    data.flows[0]!.schedules[0]!.removedHistoryPositions = [1];
    const state = applyOccurrenceRead(
      applyOccurrenceReceipt(f.state, f.receipt),
      data,
    );
    expect(state.committed).toEqual([]);
    expect(applyOccurrenceReceipt(state, f.receipt)).toBe(state);
    expect(
      presentBudgetOccurrences(optimisticOccurrenceRows(state, [])[0]!, window)
        .history,
    ).toEqual([]);
  });
});
