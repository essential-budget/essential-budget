import { describe, expect, it } from "vitest";
import {
  matchesOccurrenceWrite,
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
} from "../src/occurrence-write.js";
import {
  occurrenceMutationIntent,
  occurrenceMutationsOverlap,
  occurrenceMutationResource,
} from "../src/occurrence-intent.js";
import { resolutionMutationIntent } from "../src/resolution-intent.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
} from "../src/occurrence-state.js";
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import { resolutionFixture } from "./resolution-receipt-fixture.js";
import { snapshot, payment, window } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture(skip = false) {
  const initial = { ...snapshot(), permission: "owner" as const };
  initial.openTransactions = [payment(70), payment(71)];
  const resolved = resolutionFixture(
    skip ? "occurrence.skip" : "occurrence.resolve",
  );
  resolved.archived.transactionIds = [id(70), id(71)];
  resolved.archived.amount = -50;
  resolved.result.entities = resolved.result.entities.filter(
    (row) => row.kind !== "account",
  );
  const archivedPayments = initial.openTransactions.map((row) => ({
    ...row,
    historyId: resolved.archived.id,
    version: 2,
  }));
  resolved.result.entities.push(
    ...archivedPayments.map((entity) => ({
      kind: "transaction" as const,
      entity,
    })),
  );
  const intent = resolutionMutationIntent(resolved.command, {
    history: null,
    transactions: initial.openTransactions,
  });
  const undone = resolutionFixture("occurrence.unresolve");
  undone.command.requestId = id(96);
  undone.result.requestId = id(96);
  undone.result.scopeRevision = 9;
  undone.result.entities = undone.result.entities.filter(
    (row) => row.kind !== "account",
  );
  undone.result.entities.push(
    ...initial.openTransactions.map((row) => ({
      kind: "transaction" as const,
      entity: { ...row, version: 3 },
    })),
  );
  const undo = resolutionMutationIntent(undone.command, {
    history: resolved.archived,
    transactions: archivedPayments,
  });
  const closed = {
    ...initial,
    scopeRevision: 8,
    flows: [resolved.flow],
    openTransactions: [],
    history: [resolved.archived],
  };
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: initial.budgetId,
      permission: initial.permission,
      scopeRevision: initial.scopeRevision,
    }),
    initial,
  );
  return { initial, closed, state, intent, undo, resolved, undone };
}
function frozen(value: unknown) {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) frozen(child);
}

describe("shared occurrence writes", () => {
  it("keeps old editor intent valid and correlates each family separately", () => {
    const f = fixture();
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: id(91),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        patch: { name: { operation: "set", value: "Changed" } },
      },
      null,
    );
    const changed = {
      ...f.initial.flows[0]!,
      id: id(80),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      version: 1,
      name: "Changed",
    };
    const receipt = {
      requestId: command.requestId,
      scopeRevision: 8,
      deleted: [],
      entities: [
        { kind: "flow", entity: f.resolved.flow },
        {
          kind: "occurrence-change",
          entity: {
            id: changed.id,
            budgetId: id(20),
            flowId: id(1),
            scheduleId: id(2),
            position: 1,
            version: 1,
            name: "Changed",
            createdAt: changed.createdAt,
            updatedAt: changed.updatedAt,
          },
        },
      ],
    };
    expect(occurrenceWriteIntentSchema.parse(command)).toEqual(command);
    expect(occurrenceWriteResultSchema.parse(receipt)).toEqual(receipt);
    expect(matchesOccurrenceWrite(command, receipt)).toBe(true);
    const previous = occurrenceWriteResultSchema
      .parse(receipt)
      .entities.find((row) => row.kind === "occurrence-change")!.entity;
    const reset = occurrenceMutationIntent(
      {
        command: "occurrence.reset",
        requestId: id(92),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: 1,
      },
      previous,
    );
    expect(
      matchesOccurrenceWrite(reset, {
        requestId: reset.requestId,
        scopeRevision: 8,
        entities: [{ kind: "flow", entity: f.resolved.flow }],
        deleted: [{ kind: "occurrence-change", id: previous.id, version: 2 }],
      }),
    ).toBe(true);
  });

  it.each([false, true])(
    "keeps pending resolution explicit and projects only actual history for skip=%s",
    (skip) => {
      const f = fixture(skip);
      const pending = { command: f.intent, status: "saving" as const };
      const view = optimisticOccurrenceRows(f.state, [pending])[0]!;
      expect(view.pending).toEqual([pending]);
      frozen(view);
      const before = presentBudgetOccurrences(view, window);
      expect(before.history).toEqual([]);
      expect(before.openOccurrences.map((row) => row.position)).toEqual([1, 2]);
      expect(before.accounts[0]!.balance).toBe(1000);
      expect(matchesOccurrenceWrite(f.intent, f.resolved.result)).toBe(true);
      expect(matchesOccurrenceWrite(f.undo, f.undone.result)).toBe(true);
      expect(matchesOccurrenceWrite({}, f.resolved.result)).toBe(false);
      expect(matchesOccurrenceWrite(f.intent, f.undone.result)).toBe(false);
      expect(occurrenceMutationResource(f.intent)).toBe(id(1));
      expect(occurrenceMutationsOverlap(f.intent, f.undo)).toBe(true);
      const committed = applyOccurrenceReceipt(
        f.state,
        freeze(f.resolved.result),
      );
      expect(committed.rows).toBe(f.state.rows);
      expect(committed.readRevision).toBe(7);
      frozen(committed);
      const actual = presentBudgetOccurrences(
        optimisticOccurrenceRows(committed, [pending])[0]!,
        window,
      );
      expect(actual.openOccurrences.map((row) => row.position)).toEqual([2]);
      expect(actual.history).toEqual([f.resolved.archived]);
      expect(actual.accounts[0]!.balance).toBe(1000);
      expect(f.initial.openTransactions).toHaveLength(2);
      expect(f.initial.history).toEqual([]);
    },
  );

  it("accepts reordered identical archival replay and rejects altered history", () => {
    const f = fixture();
    const state = applyOccurrenceReceipt(f.state, f.resolved.result);
    const reordered = structuredClone(f.resolved.result);
    reordered.entities.reverse();
    reordered.entities
      .find((row) => row.kind === "history")!
      .entity.transactionIds.reverse();
    expect(applyOccurrenceReceipt(state, reordered)).toBe(state);
    reordered.entities.find((row) => row.kind === "history")!.entity.name =
      "Changed";
    expect(() => applyOccurrenceReceipt(state, reordered)).toThrow();
  });

  it("restores actual payments and removes exact history despite reversed receipt arrival", () => {
    const f = fixture();
    let state = applyOccurrenceReceipt(f.state, f.undone.result);
    state = applyOccurrenceReceipt(state, f.resolved.result);
    const view = optimisticOccurrenceRows(state, [
      { command: f.intent, status: "uncertain" },
    ])[0]!;
    expect(view.pending).toEqual([]);
    const actual = presentBudgetOccurrences(view, window);
    expect(actual.history).toEqual([]);
    expect(actual.openOccurrences[0]).toMatchObject({
      transactionTotal: 50,
      plannedAmount: -100,
      remainingAmount: -50,
    });
    expect(
      actual.openOccurrences[0]!.transactions.map((row) => row.id),
    ).toEqual([id(70), id(71)]);
    expect(actual.accounts[0]!.balance).toBe(1000);
    expect(actual.latestRevision).toBe(9);
    expect(actual.readRevision).toBe(7);
  });

  it("retains undo status only with exact current pinned history and no financial preview", () => {
    const f = fixture();
    const state = applyOccurrenceRead(f.state, f.closed);
    const pending = { command: f.undo, status: "uncertain" as const };
    const view = optimisticOccurrenceRows(state, [pending])[0]!;
    expect(view.pending).toEqual([pending]);
    frozen(view);
    const actual = presentBudgetOccurrences(view, window);
    expect(actual.history).toEqual([f.resolved.archived]);
    expect(actual.openOccurrences.map((row) => row.position)).toEqual([2]);
    const changed = applyOccurrenceRead(state, {
      ...f.closed,
      history: [{ ...f.resolved.archived, name: "Current" }],
    });
    expect(optimisticOccurrenceRows(changed, [pending])[0]!.pending).toEqual(
      [],
    );
    const missing = applyOccurrenceRead(state, {
      ...f.initial,
      scopeRevision: 8,
      flows: [{ ...f.initial.flows[0]!, version: 2 }],
    });
    expect(optimisticOccurrenceRows(missing, [pending])[0]!.pending).toEqual(
      [],
    );
  });

  it("compares complete open payments independently of order and suppresses changed context", () => {
    const f = fixture();
    const pending = { command: f.intent, status: "saving" as const };
    f.initial.openTransactions.reverse();
    const reversed = applyOccurrenceRead(f.state, f.initial);
    expect(optimisticOccurrenceRows(reversed, [pending])[0]!.pending).toEqual([
      pending,
    ]);
    f.initial.openTransactions[0]!.amount++;
    expect(
      optimisticOccurrenceRows(applyOccurrenceRead(reversed, f.initial), [
        pending,
      ])[0]!.pending,
    ).toEqual([]);
    const noPayments = { ...f.initial, openTransactions: [] };
    expect(
      optimisticOccurrenceRows(applyOccurrenceRead(reversed, noPayments), [
        pending,
      ])[0]!.pending,
    ).toEqual([]);
  });
  it("keeps unrelated payments and a customization whose ID equals the deleted history ID", () => {
    const f = fixture();
    f.initial.openTransactions.push(payment(72, { position: 2, amount: 35 }));
    f.initial.changes.push({
      id: f.resolved.archived.id,
      budgetId: f.initial.budgetId,
      flowId: id(1),
      scheduleId: id(2),
      position: 2,
      name: "Unaffected event",
      createdAt: f.initial.flows[0]!.createdAt,
      updatedAt: f.initial.flows[0]!.updatedAt,
      version: 1,
    });
    let state = applyOccurrenceRead(f.state, f.initial);
    state = applyOccurrenceReceipt(state, f.resolved.result);
    state = applyOccurrenceReceipt(state, f.undone.result);
    const actual = presentBudgetOccurrences(
      optimisticOccurrenceRows(state, [])[0]!,
      window,
    );
    expect(actual.history).toEqual([]);
    expect(actual.openOccurrences.map((row) => row.position)).toEqual([1, 2]);
    expect(
      actual.openOccurrences[0]!.transactions.map((row) => row.id),
    ).toEqual([id(70), id(71)]);
    expect(actual.openOccurrences[1]).toMatchObject({
      name: "Unaffected event",
      transactionTotal: 35,
      remainingAmount: -65,
    });
    expect(
      actual.openOccurrences[1]!.transactions.map((row) => row.id),
    ).toEqual([id(72)]);
    expect(actual.accounts[0]!.balance).toBe(1000);
  });
});
