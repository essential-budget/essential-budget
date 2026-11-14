import { describe, expect, it } from "vitest";
import { flowAccountReplacementIntent } from "../src/flow-account-replacement-intent.js";
import { flowAccountReplacementResultSchema } from "../src/flow-account-replacement.js";
import { accountReplacementFixture } from "./flow-account-intent-fixture.js";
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
import { freeze, id } from "./fixtures.js";

function fixture(empty = false) {
  const { initial, command, result } = accountReplacementFixture();
  if (empty) command.oldAccountId = id(44);
  const intent = flowAccountReplacementIntent(command, initial);
  const receipt = flowAccountReplacementResultSchema.parse(
    empty
      ? {
          requestId: command.requestId,
          scopeRevision: 8,
          updatedCount: 0,
          entities: [],
          deleted: [],
        }
      : result,
  );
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

describe("bulk account replacement in the complete budget owner", () => {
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
    destination.accounts[1]!.name = "Synthetic later destination";
    expect(
      optimisticOccurrenceRows(
        applyOccurrenceRead(state, destination),
        pending,
      )[0]!.pending,
    ).toEqual([]);
  });

  it("shows only actual committed parents and accounts until a complete read replaces the baseline", () => {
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
    expect(presentation.accounts).toEqual(
      initial.accounts.map(
        (account) =>
          receipt.entities.find(
            (row) => row.kind === "account" && row.entity.id === account.id,
          )?.entity ?? account,
      ),
    );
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
