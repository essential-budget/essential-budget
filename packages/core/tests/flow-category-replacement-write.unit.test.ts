import { describe, expect, it } from "vitest";
import {
  flowCategoryReplacementIntent,
  flowCategoryReplacementResultSchema,
} from "../src/flow-category-replacement.js";
import {
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
  matchesOccurrenceWrite,
} from "../src/occurrence-write.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
} from "../src/occurrence-state.js";
import {
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
} from "../src/occurrence-intent.js";
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import { snapshot } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture(empty = false) {
  const initial = snapshot();
  initial.permission = "owner";
  initial.categories.push({
    ...initial.categories[0]!,
    id: id(5),
    name: "Synthetic destination",
  });
  const intent = flowCategoryReplacementIntent(
    {
      command: "flow.replaceCategory",
      requestId: id(99),
      budgetId: initial.budgetId,
      expectedScopeRevision: 7,
      oldCategoryId: empty ? id(44) : id(4),
      newCategoryId: id(5),
    },
    initial,
  );
  const receipt = flowCategoryReplacementResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 8,
    updatedCount: empty ? 0 : 1,
    entities: empty
      ? []
      : [
          {
            kind: "flow",
            entity: { ...initial.flows[0], categoryId: id(5), version: 2 },
          },
        ],
    deleted: [],
  });
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: initial.budgetId,
      permission: "owner",
      scopeRevision: 7,
    }),
    initial,
  );
  return { initial, intent, receipt, state };
}
const window = { from: null, until: "2026-01-15", locale: "en-US" };

describe("bulk category replacement in the complete budget owner", () => {
  it.each([false, true])(
    "registers exact original and committed result contracts, empty=%s",
    (empty) => {
      const { intent, receipt } = fixture(empty);
      expect(occurrenceWriteIntentSchema.parse(intent)).toEqual(intent);
      expect(occurrenceWriteResultSchema.parse(receipt)).toEqual(receipt);
      expect(matchesOccurrenceWrite(freeze(intent), freeze(receipt))).toBe(
        true,
      );
      expect(
        matchesOccurrenceWrite(intent, { ...receipt, requestId: id(98) }),
      ).toBe(false);
    },
  );

  it("serializes budget-wide requests and retains pending originals without changing canonical rows", () => {
    const { initial, intent, state } = fixture();
    const view = optimisticOccurrenceRows(state, [
      { command: intent, status: "uncertain" },
    ])[0]!;
    expect(view.data).toBe(state.rows[0]);
    expect(view.data).toEqual(initial);
    expect(view.pending).toEqual([{ command: intent, status: "uncertain" }]);
    expect(occurrenceMutationResource(intent)).toBe(
      `budget:${initial.budgetId}`,
    );
    const other = { budgetId: initial.budgetId, flowId: id(100) };
    expect(occurrenceMutationsOverlap(intent, other)).toBe(true);
    expect(occurrenceMutationsOverlap(other, intent)).toBe(true);
    expect(
      occurrenceMutationsOverlap(intent, { ...other, budgetId: id(21) }),
    ).toBe(false);
    expect(presentBudgetOccurrences(view, window).flows).toEqual(initial.flows);
  });

  it("hides an original draft after a newer commit or a changed complete original", () => {
    const { initial, intent, receipt, state } = fixture();
    const pending = [{ command: intent, status: "saving" as const }];
    expect(
      optimisticOccurrenceRows(
        applyOccurrenceReceipt(state, receipt),
        pending,
      )[0]!.pending,
    ).toEqual([]);
    const renamed = structuredClone(initial);
    renamed.flows[0]!.name = "Synthetic newer original";
    expect(
      optimisticOccurrenceRows(applyOccurrenceRead(state, renamed), pending)[0]!
        .pending,
    ).toEqual([]);
    const destination = structuredClone(initial);
    destination.categories[1]!.name = "Synthetic later destination";
    expect(
      optimisticOccurrenceRows(
        applyOccurrenceRead(state, destination),
        pending,
      )[0]!.pending,
    ).toEqual([]);
  });

  it("shows only actual committed parents until a complete read replaces the baseline", () => {
    const { initial, receipt, state } = fixture();
    const committed = applyOccurrenceReceipt(state, freeze(receipt));
    expect(committed.rows).toBe(state.rows);
    expect(committed.readRevision).toBe(7);
    expect(committed.scopeRevision).toBe(8);
    const presentation = presentBudgetOccurrences(
      optimisticOccurrenceRows(committed, [])[0]!,
      window,
    );
    expect(presentation.flows[0]).toEqual(receipt.entities[0]!.entity);
    expect(presentation.accounts).toEqual(initial.accounts);
    expect(presentation.categories).toEqual(initial.categories);
    expect(committed.rows[0]).toEqual(initial);
    expect(() =>
      applyOccurrenceReceipt(committed, {
        ...receipt,
        updatedCount: 0,
        entities: [],
      }),
    ).toThrow("invalid_input");
  });

  it("records an empty receipt revision without inventing parents or changing financial presentation", () => {
    const { initial, receipt, state } = fixture(true);
    const committed = applyOccurrenceReceipt(state, receipt);
    const shown = presentBudgetOccurrences(
      optimisticOccurrenceRows(committed, [])[0]!,
      window,
    );
    expect(shown.latestRevision).toBe(8);
    expect(shown.readRevision).toBe(7);
    expect(shown.flows).toEqual(initial.flows);
    expect(shown.accounts).toEqual(initial.accounts);
    expect(committed.rows).toBe(state.rows);
    const refreshed = applyOccurrenceRead(committed, {
      ...initial,
      scopeRevision: 8,
    });
    expect(refreshed.committed).toEqual([]);
    expect(refreshed.readRevision).toBe(8);
  });
});
