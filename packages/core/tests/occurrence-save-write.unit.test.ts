import { describe, expect, it } from "vitest";
import {
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
  matchesOccurrenceWrite,
} from "../src/occurrence-write.js";
import { occurrenceSaveIntent } from "../src/occurrence-save-intent.js";
import { occurrenceSaveResultSchema } from "../src/occurrence-save.js";
import {
  occurrenceMutationIntent,
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
} from "../src/occurrence-intent.js";
import { transactionMutationIntent } from "../src/transaction-intent.js";
import { resolutionMutationIntent } from "../src/resolution-intent.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
} from "../src/occurrence-state.js";
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import { snapshot, payment, window } from "./budget-occurrences-fixture.js";
import { saveBaseline, saveIntent } from "./occurrence-save-intent-fixture.js";
import {
  command,
  create,
  remove,
  result,
} from "./occurrence-save-receipt-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const baseline = saveBaseline();
  const initial = {
    ...snapshot(),
    permission: "owner" as const,
    openTransactions: baseline.transactions,
  };
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: initial.budgetId,
      permission: initial.permission,
      scopeRevision: initial.scopeRevision,
    }),
    initial,
  );
  return { initial, state, intent: saveIntent(), receipt: result() };
}
const project = (state: ReturnType<typeof initialOccurrenceRecords>) =>
  presentBudgetOccurrences(optimisticOccurrenceRows(state, [])[0]!, window);

describe("combined Save in shared occurrence state", () => {
  it("keeps strict combined correlation and overlap with every older command family", () => {
    const f = fixture();
    expect(occurrenceWriteIntentSchema.parse(f.intent)).toEqual(f.intent);
    expect(occurrenceWriteResultSchema.parse(f.receipt)).toEqual(f.receipt);
    expect(matchesOccurrenceWrite(f.intent, f.receipt)).toBe(true);
    expect(
      matchesOccurrenceWrite(f.intent, { ...f.receipt, created: [] }),
    ).toBe(false);
    const target = {
      requestId: id(990),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
    };
    const old = [
      occurrenceMutationIntent(
        {
          ...target,
          command: "occurrence.update",
          expectedVersion: null,
          patch: { name: { operation: "set", value: "Old family" } },
        },
        null,
      ),
      resolutionMutationIntent(
        { ...target, command: "occurrence.resolve", paidDate: null },
        { history: null, transactions: f.initial.openTransactions },
      ),
      transactionMutationIntent(
        { ...target, command: "transaction.create", input: create.input },
        {
          transaction: null,
          posting: { accountId: id(3), transferToAccountId: null },
        },
      ),
    ];
    expect(occurrenceMutationResource(f.intent)).toBe(id(1));
    for (const intent of old) {
      expect(occurrenceMutationsOverlap(f.intent, intent)).toBe(true);
      expect(matchesOccurrenceWrite(intent, f.receipt)).toBe(false);
    }
  });
  it("retains pending status without creating payments, changes or balances", () => {
    const f = fixture();
    const pending = { command: freeze(f.intent), status: "saving" as const };
    const view = optimisticOccurrenceRows(f.state, [pending])[0]!;
    expect(view.pending).toEqual([pending]);
    expect(Object.isFrozen(view.pending[0]!.command.baseline)).toBe(true);
    const before = presentBudgetOccurrences(view, window);
    expect(before.accounts[0]!.balance).toBe(1000);
    expect(before.openOccurrences[0]!.transactionTotal).toBe(60);
    expect(before.openOccurrences[0]!.name).toBe(f.initial.flows[0]!.name);
    const committed = applyOccurrenceReceipt(f.state, freeze(f.receipt));
    expect(committed.rows).toBe(f.state.rows);
    expect(committed.readRevision).toBe(7);
    expect(optimisticOccurrenceRows(committed, [pending])[0]!.pending).toEqual(
      [],
    );
    const after = project(committed);
    expect(after.accounts[0]!.balance).toBe(995);
    expect(after.openOccurrences[0]).toMatchObject({
      name: "Synthetic event",
      transactionTotal: 65,
      remainingAmount: -35,
    });
    expect(
      after.openOccurrences[0]!.transactions.map((row) => row.id).toSorted(),
    ).toEqual([id(80), id(81)]);
    expect(f.initial.openTransactions.map((row) => row.id)).toEqual([
      id(81),
      id(82),
    ]);
  });
  it.each([
    "parent",
    "change",
    "payment",
    "missing payment",
    "extra payment",
    "account",
    "unrelated account",
    "category",
    "unrelated category",
    "category type",
  ])(
    "hides pending status after original %s context changes without altering the intent",
    (kind) => {
      const f = fixture();
      const current = structuredClone(f.initial);
      if (kind === "parent") current.flows[0]!.name = "New parent";
      else if (kind === "change")
        current.changes = [
          f.receipt.entities.find((row) => row.kind === "occurrence-change")!
            .entity,
        ];
      else if (kind === "payment")
        current.openTransactions[0]!.description = "New description";
      else if (kind === "missing payment") current.openTransactions.pop();
      else if (kind === "extra payment")
        current.openTransactions.push(payment(99));
      else if (kind === "account") current.accounts = [];
      else if (kind === "unrelated account") current.accounts[0]!.id = id(999);
      else if (kind === "category") current.categories = [];
      else if (kind === "unrelated category")
        current.categories[0]!.id = id(999);
      else current.categories[0]!.type = "income";
      expect(
        optimisticOccurrenceRows(applyOccurrenceRead(f.state, current), [
          { command: f.intent, status: "uncertain" },
        ])[0]!.pending,
      ).toEqual([]);
      expect(f.intent).toEqual(saveIntent());
    },
  );
  it("matches existing customization and original payments independent of order and account activity", () => {
    const f = fixture();
    const change = f.receipt.entities.find(
      (row) => row.kind === "occurrence-change",
    )!.entity;
    f.initial.changes = [change];
    const intent = occurrenceSaveIntent(
      { ...command, change: null },
      { ...saveBaseline(), change },
    );
    f.initial.openTransactions.reverse();
    f.initial.accounts[0]!.balance = 4321;
    f.initial.accounts[0]!.version = 9;
    const pending = { command: intent, status: "uncertain" as const };
    expect(
      optimisticOccurrenceRows(applyOccurrenceRead(f.state, f.initial), [
        pending,
      ])[0]!.pending,
    ).toEqual([pending]);
    f.initial.changes[0]!.name = "Changed original";
    expect(
      optimisticOccurrenceRows(applyOccurrenceRead(f.state, f.initial), [
        pending,
      ])[0]!.pending,
    ).toEqual([]);
  });
  it("canonicalizes multiple creations and deletions while rejecting remapped identities", () => {
    const f = fixture();
    const baseline = saveBaseline();
    baseline.transactions.push(payment(83, { amount: 12 }));
    const intent = occurrenceSaveIntent(
      {
        ...command,
        transactions: [
          ...command.transactions,
          {
            ...create,
            operationId: id(904),
            input: { ...create.input, amount: 15 },
          },
          { ...remove, operationId: id(905), transactionId: id(83) },
        ],
      },
      baseline,
    );
    const receipt = occurrenceSaveResultSchema.parse({
      ...f.receipt,
      entities: [
        ...f.receipt.entities,
        { kind: "transaction", entity: payment(84, { amount: 15 }) },
      ],
      deleted: [
        ...f.receipt.deleted,
        { kind: "transaction", id: id(83), version: 2 },
      ],
      created: [
        ...f.receipt.created,
        { operationId: id(904), transactionId: id(84) },
      ],
    });
    expect(matchesOccurrenceWrite(intent, receipt)).toBe(true);
    const state = applyOccurrenceReceipt(f.state, receipt);
    const reordered = {
      ...receipt,
      entities: receipt.entities.toReversed(),
      deleted: receipt.deleted.toReversed(),
      created: receipt.created.toReversed(),
    };
    expect(applyOccurrenceReceipt(state, freeze(reordered))).toBe(state);
    const altered = structuredClone(receipt);
    altered.created[0]!.operationId = id(999);
    expect(() => applyOccurrenceReceipt(state, altered)).toThrow(
      "invalid_input",
    );
    const changedDeletion = structuredClone(receipt);
    changedDeletion.deleted[0]!.version = 3;
    expect(() => applyOccurrenceReceipt(state, changedDeletion)).toThrow(
      "invalid_input",
    );
  });
  it("projects a later reset and multiple deletions despite reversed arrival and acknowledges only complete reads", () => {
    const f = fixture();
    const flow = f.receipt.entities.find((row) => row.kind === "flow")!.entity;
    const account = f.receipt.entities.find(
      (row) => row.kind === "account",
    )!.entity;
    const change = f.receipt.entities.find(
      (row) => row.kind === "occurrence-change",
    )!.entity;
    const payments = f.receipt.entities
      .filter((row) => row.kind === "transaction")
      .map((row) => row.entity);
    const nextIntent = occurrenceSaveIntent(
      {
        ...command,
        requestId: id(801),
        expectedFlowVersion: 2,
        change: { operation: "reset", expectedVersion: 1 },
        transactions: payments.map((row, index) => ({
          operation: "delete",
          operationId: id(950 + index),
          transactionId: row.id,
          expectedVersion: row.version,
        })),
      },
      {
        flow,
        change,
        accounts: [account],
        categories: f.initial.categories,
        transactions: payments,
      },
    );
    const later = occurrenceSaveResultSchema.parse({
      requestId: id(801),
      scopeRevision: 9,
      entities: [
        { kind: "flow", entity: { ...flow, version: 3 } },
        { kind: "account", entity: { ...account, version: 3, balance: 1060 } },
      ],
      deleted: [
        { kind: "occurrence-change", id: change.id, version: 2 },
        ...payments.map((row) => ({
          kind: "transaction",
          id: row.id,
          version: row.version + 1,
        })),
      ],
      created: [],
    });
    expect(matchesOccurrenceWrite(nextIntent, later)).toBe(true);
    let state = applyOccurrenceReceipt(f.state, later);
    state = applyOccurrenceReceipt(state, f.receipt);
    expect(
      applyOccurrenceReceipt(state, {
        ...later,
        deleted: later.deleted.toReversed(),
      }),
    ).toBe(state);
    const actual = project(state);
    expect(actual.openOccurrences[0]).toMatchObject({
      name: f.initial.flows[0]!.name,
      transactionTotal: 0,
    });
    expect(actual.openOccurrences[0]!.transactions).toEqual([]);
    expect(actual.accounts[0]!.balance).toBe(1060);
    expect(state.rows[0]).toEqual(f.initial);
    const refreshed = applyOccurrenceRead(state, {
      ...f.initial,
      scopeRevision: 9,
      flows: actual.flows,
      accounts: actual.accounts,
      changes: [],
      openTransactions: [],
    });
    expect(refreshed.committed).toEqual([]);
    expect(refreshed.readRevision).toBe(9);
  });
});
