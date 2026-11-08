import { describe, expect, it } from "vitest";
import {
  transactionMutationIntent,
  transactionMutationIntentSchema,
} from "../src/transaction-intent.js";
import { transactionMutationResultSchema } from "../src/transactions.js";
import {
  matchesOccurrenceWrite,
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
} from "../src/occurrence-write.js";
import {
  occurrenceMutationIntent,
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
} from "../src/occurrence-intent.js";
import { resolutionMutationIntent } from "../src/resolution-intent.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
} from "../src/occurrence-state.js";
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import {
  snapshot,
  payment,
  history,
  metadata,
  window,
} from "./budget-occurrences-fixture.js";
import {
  create,
  update,
  remove,
  result,
  changePayment,
  deleted,
} from "./transaction-receipt-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture(kind: "create" | "update" | "delete" = "update") {
  const initial = { ...snapshot(), permission: "owner" as const };
  if (kind !== "create") initial.openTransactions = [payment()];
  const command =
    kind === "create"
      ? create
      : kind === "update"
        ? { ...update, patch: { amount: 40 } }
        : remove;
  const intent = transactionMutationIntent(command, {
    transaction: kind === "create" ? null : payment(),
    posting: { accountId: id(3), transferToAccountId: null },
  });
  const receipt = transactionMutationResultSchema.parse(
    kind === "create"
      ? result()
      : kind === "update"
        ? changePayment({ amount: 40, version: 2 })
        : deleted(),
  );
  receipt.entities = receipt.entities.map((row) =>
    row.kind === "account"
      ? {
          ...row,
          entity: {
            ...row.entity,
            balance: kind === "create" ? 975 : kind === "update" ? 985 : 1025,
          },
        }
      : row,
  );
  const state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: initial.budgetId,
      permission: initial.permission,
      scopeRevision: initial.scopeRevision,
    }),
    initial,
  );
  return { initial, intent, receipt, state };
}
function projected(state: ReturnType<typeof initialOccurrenceRecords>) {
  return presentBudgetOccurrences(
    optimisticOccurrenceRows(state, [])[0]!,
    window,
  );
}
describe("transactions in shared occurrence presentation", () => {
  it.each(["create", "update", "delete"] as const)(
    "shares strict %s correlation and parent-flow overlap with existing families",
    (kind) => {
      const f = fixture(kind);
      expect(occurrenceWriteIntentSchema.parse(f.intent)).toEqual(f.intent);
      expect(occurrenceWriteResultSchema.parse(f.receipt)).toEqual(f.receipt);
      expect(matchesOccurrenceWrite(f.intent, f.receipt)).toBe(true);
      expect(
        matchesOccurrenceWrite(f.intent, { ...f.receipt, requestId: id(999) }),
      ).toBe(false);
      const target = {
        requestId: id(900),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
      };
      const edit = occurrenceMutationIntent(
        {
          ...target,
          command: "occurrence.update",
          expectedVersion: null,
          patch: { name: { operation: "set", value: "Synthetic edit" } },
        },
        null,
      );
      const resolve = resolutionMutationIntent(
        { ...target, command: "occurrence.resolve", paidDate: null },
        { history: null, transactions: f.initial.openTransactions },
      );
      expect(occurrenceMutationResource(f.intent)).toBe(id(1));
      expect(occurrenceMutationsOverlap(f.intent, edit)).toBe(true);
      expect(occurrenceMutationsOverlap(f.intent, resolve)).toBe(true);
    },
  );
  it.each(["create", "update", "delete"] as const)(
    "retains pending %s context without fabricating financial rows",
    (kind) => {
      const f = fixture(kind);
      const pending = { command: freeze(f.intent), status: "saving" as const };
      const view = optimisticOccurrenceRows(f.state, [pending])[0]!;
      expect(view.pending).toEqual([pending]);
      expect(Object.isFrozen(view.pending[0]!.command.baseline)).toBe(true);
      expect(Object.isFrozen(f.intent.baseline.posting)).toBe(true);
      const before = presentBudgetOccurrences(view, window);
      expect(before.accounts[0]!.balance).toBe(1000);
      expect(
        before.openOccurrences.find((row) => row.position === 1)!
          .transactionTotal,
      ).toBe(kind === "create" ? 0 : 25);
      const committed = applyOccurrenceReceipt(f.state, freeze(f.receipt));
      expect(committed.rows).toBe(f.state.rows);
      expect(committed.readRevision).toBe(7);
      const after = presentBudgetOccurrences(
        optimisticOccurrenceRows(committed, [pending])[0]!,
        window,
      );
      expect(after.accounts[0]!.balance).toBe(
        kind === "create" ? 975 : kind === "update" ? 985 : 1025,
      );
      expect(
        after.openOccurrences.find((row) => row.position === 1)!
          .transactionTotal,
      ).toBe(kind === "create" ? 25 : kind === "update" ? 40 : 0);
      expect(
        optimisticOccurrenceRows(committed, [pending])[0]!.pending,
      ).toEqual([]);
      expect(f.initial.flows[0]!.version).toBe(1);
      expect(f.initial.openTransactions).toEqual(
        kind === "create" ? [] : [payment()],
      );
    },
  );
  it("suppresses stale original payment fields and missing originals", () => {
    const f = fixture();
    const pending = { command: f.intent, status: "uncertain" as const };
    for (const openTransactions of [
      [],
      [payment(80, { amount: 26 })],
      [payment(80, { version: 2 })],
    ]) {
      const state = applyOccurrenceRead(f.state, {
        ...f.initial,
        openTransactions,
      });
      expect(optimisticOccurrenceRows(state, [pending])[0]!.pending).toEqual(
        [],
      );
    }
  });
  it("checks inherited and explicitly cleared effective posting context", () => {
    const f = fixture();
    const otherAccount = { ...f.initial.accounts[0]!, id: id(9) };
    f.initial.accounts.push(otherAccount);
    f.initial.categories[0]!.type = "transfer";
    f.initial.categories.push({
      ...f.initial.categories[0]!,
      id: id(10),
      type: "expense",
    });
    f.initial.flows[0]!.transferToAccountId = id(9);
    let state = applyOccurrenceRead(f.state, f.initial);
    const pending = { command: f.intent, status: "saving" as const };
    expect(optimisticOccurrenceRows(state, [pending])[0]!.pending).toEqual([]);
    f.initial.changes.push({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      accountId: id(9),
      categoryId: id(10),
      transferToAccountId: null,
    });
    state = applyOccurrenceRead(state, f.initial);
    expect(optimisticOccurrenceRows(state, [pending])[0]!.pending).toEqual([]);
    const overridden = transactionMutationIntentSchema.parse({
      ...f.intent,
      baseline: {
        ...f.intent.baseline,
        posting: { accountId: id(9), transferToAccountId: null },
      },
    });
    expect(
      optimisticOccurrenceRows(state, [{ ...pending, command: overridden }])[0]!
        .pending,
    ).toEqual([{ ...pending, command: overridden }]);
  });
  it("retains exact replay and rejects a changed payment receipt", () => {
    const f = fixture();
    const state = applyOccurrenceReceipt(f.state, f.receipt);
    const replay = { ...f.receipt, entities: f.receipt.entities.toReversed() };
    expect(applyOccurrenceReceipt(state, replay)).toBe(state);
    expect(() =>
      applyOccurrenceReceipt(state, changePayment({ amount: 41 }, f.receipt)),
    ).toThrow("invalid_input");
  });
  it("does not resurrect older transaction upserts after a tombstone", () => {
    const f = fixture("delete");
    let state = applyOccurrenceReceipt(f.state, f.receipt);
    const stale = result();
    stale.requestId = id(901);
    stale.scopeRevision = 9;
    stale.entities = stale.entities.map((row) =>
      row.kind === "flow"
        ? { ...row, entity: { ...row.entity, version: 3 } }
        : row,
    );
    state = applyOccurrenceReceipt(state, stale);
    expect(
      projected(state).openOccurrences.find((row) => row.position === 1)!
        .transactions,
    ).toEqual([]);
    const newer = transactionMutationResultSchema.parse(
      changePayment({ version: 3 }, stale),
    );
    newer.requestId = id(902);
    newer.scopeRevision = 10;
    state = applyOccurrenceReceipt(state, newer);
    expect(
      projected(state)
        .openOccurrences.find((row) => row.position === 1)!
        .transactions.map((row) => row.id),
    ).toEqual([id(80)]);
  });
  it("keeps unrelated history, customization and payment positions sharing the deletion ID", () => {
    const f = fixture("delete");
    f.initial.openTransactions.push(payment(81, { position: 2, amount: 35 }));
    f.initial.changes.push({
      ...metadata,
      id: id(80),
      flowId: id(1),
      scheduleId: id(2),
      position: 2,
      name: "Synthetic retained customization",
    });
    const retained = {
      ...history(),
      id: id(80),
      position: 3,
      transactionIds: [],
      dueDate: "2026-02-01",
      payOnDate: "2026-02-01",
      paidDate: "2026-02-01",
    };
    f.initial.history.push(retained);
    f.initial.flows[0]!.schedules[0]!.resolvedPositions = [3];
    f.receipt.entities = f.receipt.entities.map((row) =>
      row.kind === "flow"
        ? {
            ...row,
            entity: { ...row.entity, schedules: f.initial.flows[0]!.schedules },
          }
        : row,
    );
    const state = applyOccurrenceReceipt(
      applyOccurrenceRead(f.state, f.initial),
      f.receipt,
    );
    const actual = projected(state);
    expect(actual.history).toEqual([retained]);
    expect(
      actual.openOccurrences.find((row) => row.position === 1)!.transactions,
    ).toEqual([]);
    expect(
      actual.openOccurrences.find((row) => row.position === 2),
    ).toMatchObject({
      name: "Synthetic retained customization",
      transactionTotal: 35,
      remainingAmount: -65,
    });
  });
});
