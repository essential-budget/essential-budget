import { describe, expect, it } from "vitest";
import {
  occurrenceMoveIntent,
  matchesOccurrenceMoveOriginal,
} from "../src/occurrence-move-intent.js";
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
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import { occurrenceMoveReceiptFixture } from "./occurrence-move-receipt-fixture.js";
import {
  metadata,
  payment,
  history,
  window,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const values = occurrenceMoveReceiptFixture();
  values.initial.openTransactions.push(payment());
  values.initial.changes.push({
    ...metadata,
    id: id(71),
    flowId: id(1),
    scheduleId: id(7),
    position: 1,
    name: "Synthetic second schedule",
  });
  values.command.moves[1]!.expectedVersion = 1;
  const saved = values.receipt.entities.find(
    (row) => row.kind === "occurrence-change" && row.entity.id === id(71),
  )!;
  if (saved.kind !== "occurrence-change")
    throw new Error("Missing fixture change");
  saved.entity.version = 2;
  saved.entity.name = "Synthetic second schedule";
  const intent = occurrenceMoveIntent(values.command, values.initial);
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: id(20),
      permission: "edit",
      scopeRevision: 7,
    }),
    values.initial,
  );
  return { ...values, intent, state };
}

describe("grouped moves in shared occurrence state", () => {
  it("accepts and correlates the entire grouped request and receipt", () => {
    const f = fixture();
    expect(occurrenceWriteIntentSchema.parse(f.intent)).toEqual(f.intent);
    expect(occurrenceWriteResultSchema.parse(f.receipt)).toEqual(f.receipt);
    expect(matchesOccurrenceWrite(f.intent, f.receipt)).toBe(true);
    expect(
      matchesOccurrenceWrite(f.intent, {
        ...f.receipt,
        entities: f.receipt.entities.filter(
          (row) =>
            (row.kind === "flow" ? row.entity.id : row.entity.flowId) !== id(5),
        ),
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceWrite(f.intent, { ...f.receipt, requestId: id(999) }),
    ).toBe(false);
  });
  it("serializes same-budget occurrence writes while a complete-revision move is pending", () => {
    const { intent } = fixture();
    const ordinary = { budgetId: id(20), flowId: id(999) };
    expect(occurrenceMutationResource(intent)).toBe(`budget:${id(20)}`);
    expect(occurrenceMutationsOverlap(intent, ordinary)).toBe(true);
    expect(occurrenceMutationsOverlap(ordinary, intent)).toBe(true);
    expect(occurrenceMutationsOverlap(intent, intent)).toBe(true);
    expect(
      occurrenceMutationsOverlap(intent, { ...ordinary, budgetId: id(21) }),
    ).toBe(false);
    expect(
      occurrenceMutationsOverlap(ordinary, { ...ordinary, flowId: id(998) }),
    ).toBe(false);
  });
  it("matches complete originals independently of parent and customization array order", () => {
    const f = fixture();
    const reordered = structuredClone(f.initial);
    reordered.flows.reverse();
    reordered.changes.reverse();
    expect(
      matchesOccurrenceMoveOriginal(freeze(f.intent), freeze(reordered)),
    ).toBe(true);
    expect(matchesOccurrenceMoveOriginal(null, reordered)).toBe(false);
    expect(matchesOccurrenceMoveOriginal(f.intent, null)).toBe(false);
    expect(
      matchesOccurrenceMoveOriginal(f.intent, {
        ...reordered,
        permission: "view",
      }),
    ).toBe(false);
  });
  it.each([
    "scope",
    "parent version",
    "parent content",
    "change version",
    "change content",
    "removed change",
    "new change",
    "archived",
  ])("suppresses the entire optimistic batch for changed %s", (kind) => {
    const f = fixture();
    const current = structuredClone(f.initial);
    if (kind === "scope") current.scopeRevision++;
    if (kind === "parent version") current.flows[1]!.version++;
    if (kind === "parent content") current.flows[1]!.name = "Changed original";
    if (kind === "change version") current.changes[1]!.version++;
    if (kind === "change content")
      current.changes[1]!.description = "Changed original";
    if (kind === "removed change") current.changes.pop();
    if (kind === "new change")
      current.changes.push({
        ...metadata,
        id: id(72),
        flowId: id(5),
        scheduleId: id(6),
        position: 1,
      });
    if (kind === "archived") {
      current.openTransactions = [];
      current.history = [history()];
    }
    expect(matchesOccurrenceMoveOriginal(f.intent, current)).toBe(false);
    const view = optimisticOccurrenceRows(
      applyOccurrenceRead(f.state, current),
      [{ command: f.intent, status: "saving" }],
    )[0]!;
    expect(view.pending).toEqual([]);
  });
  it.each(["saving", "uncertain"] as const)(
    "shows all date/rank drafts together for %s while preserving financial inputs",
    (status) => {
      const f = fixture();
      const view = optimisticOccurrenceRows(f.state, [
        { command: freeze(f.intent), status },
      ])[0]!;
      expect(view.pending).toHaveLength(1);
      const shown = presentBudgetOccurrences(view, window);
      expect(
        shown.openOccurrences
          .filter((row) => row.position === 1)
          .map(({ scheduleId, payOnDate, sortOrder }) => ({
            scheduleId,
            payOnDate,
            sortOrder,
          })),
      ).toEqual([
        { scheduleId: id(2), payOnDate: "2026-02-10", sortOrder: "1" },
        { scheduleId: id(7), payOnDate: "2026-02-10", sortOrder: "2" },
        { scheduleId: id(6), payOnDate: "2026-02-10", sortOrder: "3" },
      ]);
      const moving = shown.openOccurrences.find(
        (row) => row.scheduleId === id(2) && row.position === 1,
      )!;
      expect(moving.transactionTotal).toBe(25);
      expect(moving.transactions.map((row) => row.id)).toEqual([id(80)]);
      expect(shown.accounts).toEqual(f.initial.accounts);
      expect(shown.readRevision).toBe(7);
      expect(shown.latestRevision).toBe(7);
      expect(view.data).toEqual(f.initial);
      expect(view.data.changes).toHaveLength(2);
    },
  );
  it("accepts actual grouped IDs once and suppresses drafts after any newer committed revision", () => {
    const f = fixture();
    const committed = applyOccurrenceReceipt(f.state, freeze(f.receipt));
    expect(committed.rows).toBe(f.state.rows);
    expect(committed.committed).toEqual([f.receipt]);
    expect(
      optimisticOccurrenceRows(committed, [
        { command: f.intent, status: "uncertain" },
      ])[0]!.pending,
    ).toEqual([]);
    const reordered = structuredClone(f.receipt);
    reordered.entities.reverse();
    expect(applyOccurrenceReceipt(committed, reordered)).toBe(committed);
    const shown = presentBudgetOccurrences(
      optimisticOccurrenceRows(committed, [])[0]!,
      window,
    );
    expect(
      shown.openOccurrences
        .filter((row) => row.position === 1)
        .map((row) => row.payOnDate),
    ).toEqual(Array(3).fill("2026-02-10"));
    expect(shown.flows.map((row) => row.version)).toEqual([2, 2]);
    expect(shown.accounts).toEqual(f.initial.accounts);
    expect(shown.readRevision).toBe(7);
    expect(shown.latestRevision).toBe(8);
  });
  it("never replaces a newer complete read with old replay", () => {
    const f = fixture();
    const newer = {
      ...f.initial,
      scopeRevision: 9,
      flows: f.initial.flows.map((row) => ({
        ...row,
        version: 3,
        name: "Newer confirmed",
      })),
    };
    const state = applyOccurrenceRead(f.state, newer);
    expect(applyOccurrenceReceipt(state, f.receipt)).toBe(state);
    const view = optimisticOccurrenceRows(state, [
      { command: f.intent, status: "uncertain" },
    ])[0]!;
    expect(view.data).toEqual(newer);
    expect(view.pending).toEqual([]);
    expect(view.committed).toEqual([]);
  });
});
