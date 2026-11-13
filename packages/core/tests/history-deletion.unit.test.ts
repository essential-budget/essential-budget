import { describe, expect, it } from "vitest";
import {
  historyDeletionCommandSchema,
  historyDeletionIntentCommand,
  historyDeletionIntentSchema,
  historyDeletionResultSchema,
  matchesHistoryDeletionReceipt,
  type HistoryDeletionIntent,
} from "../src/history-deletion.js";
import {
  historyDeletionContext,
  historyDeletionBlocker,
  historyDeletionIntent,
} from "../src/history-deletion-context.js";
import type { HistoryTransactions } from "../src/history-transactions.js";
import { snapshot, history, payment } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

function fixture(paid = true) {
  const data = snapshot();
  const original = history();
  original.transactionIds = paid ? [id(70)] : [];
  data.history = [original];
  data.flows[0]!.schedules[0]!.resolvedPositions = [1];
  const archive: HistoryTransactions = {
    budgetId: data.budgetId,
    permission: "view",
    scopeRevision: 7,
    history: {
      id: original.id,
      version: 1,
      flowId: original.flowId,
      scheduleId: original.scheduleId,
      position: 1,
    },
    totalCount: paid ? 1 : 0,
    items: paid ? [{ ...payment(70), historyId: original.id }] : [],
  };
  const command = {
    command: "history.delete",
    requestId: id(100),
    budgetId: id(20),
    historyId: id(90),
    expectedVersion: 1,
    expectedScopeRevision: 7,
  };
  const result = {
    requestId: id(100),
    scopeRevision: 8,
    entities: [],
    deleted: [{ kind: "history", id: id(90), budgetId: id(20), version: 2 }],
  };
  const context = () => historyDeletionContext(data, original.id, archive);
  const intent = () => historyDeletionIntent(id(100), context());
  return { data, original, archive, command, result, context, intent };
}

describe("explicit History removal preparation", () => {
  it.each([false, true])(
    "pins the original complete archive with paid=%s and no balance or restore choices",
    (paid) => {
      const f = fixture(paid);
      const before = structuredClone({ data: f.data, archive: f.archive });
      const context = f.context();
      const prepared = historyDeletionIntent(id(100), context);
      expect(historyDeletionIntentCommand(prepared)).toEqual(f.command);
      expect(prepared.baseline).toEqual({
        history: f.original,
        transactions: f.archive.items,
      });
      expect({ data: f.data, archive: f.archive }).toEqual(before);
      expect(Object.isFrozen(context)).toBe(true);
      expect(Object.isFrozen(context.baseline.history)).toBe(true);
      expect(Object.isFrozen(context.transactions)).toBe(true);
      f.original.name = "Later name";
      f.original.version++;
      f.data.scopeRevision++;
      f.data.accounts[0]!.balance = 0;
      if (paid) {
        expect(Object.isFrozen(context.transactions[0])).toBe(true);
        f.archive.items[0]!.amount = 999;
      }
      expect(historyDeletionIntent(id(100), context)).toEqual(prepared);
      expect(matchesHistoryDeletionReceipt(f.command, f.result)).toBe(true);
    },
  );

  it.each(["resolved", "deleted"] as const)(
    "permits explicit removal of %s after live definitions were removed",
    (status) => {
      const f = fixture();
      f.original.status = status;
      f.original.flowId = null;
      f.original.accountId = null;
      f.original.categoryId = null;
      f.original.amount = -Number.MAX_SAFE_INTEGER;
      f.original.budgetedAmount = 0;
      f.original.description = "  Recorded notes  ";
      f.archive.history.flowId = null;
      f.archive.items[0]!.flowId = null;
      f.archive.items[0]!.amount = Number.MAX_SAFE_INTEGER;
      f.data.flows = [];
      f.data.accounts = [];
      f.data.categories = [];
      expect(f.intent().baseline).toEqual({
        history: f.original,
        transactions: f.archive.items,
      });
      expect(historyDeletionIntentCommand(f.intent())).toEqual(f.command);
    },
  );

  it("retains zero-valued actual payments and changed live definitions", () => {
    const f = fixture();
    f.archive.items[0]!.amount = 0;
    f.archive.items[0]!.description = "  exact  ";
    f.data.flows[0]!.schedules[0]!.amount = 789;
    f.data.flows[0]!.schedules[0]!.monthDays = [3];
    f.data.flows[0]!.name = "Renamed live definition";
    expect(f.intent().baseline.transactions[0]).toEqual(f.archive.items[0]);
    expect(f.intent().baseline.history.name).toBe("Synthetic frozen");
  });

  it("refuses stale, incomplete, mismatched or missing archive input", () => {
    const f = fixture();
    expect(() => historyDeletionContext(f.data, id(99), f.archive)).toThrow();
    expect(() =>
      historyDeletionContext(f.data, "invalid", f.archive),
    ).toThrow();
    expect(() => historyDeletionIntent("invalid", f.context())).toThrow();
    expect(() =>
      historyDeletionContext(f.data, f.original.id, {
        ...f.archive,
        scopeRevision: 8,
      }),
    ).toThrow();
    expect(() =>
      historyDeletionContext(f.data, f.original.id, {
        ...f.archive,
        items: [],
      }),
    ).toThrow();
    expect(() =>
      historyDeletionContext(f.data, f.original.id, {
        ...f.archive,
        history: { ...f.archive.history, version: 2 },
      }),
    ).toThrow();
  });
});

describe("strict original History deletion intent", () => {
  const invalid: [string, (value: HistoryDeletionIntent) => void][] = [
    [
      "history identity",
      (v) => {
        v.historyId = id(99);
      },
    ],
    [
      "budget identity",
      (v) => {
        v.budgetId = id(99);
      },
    ],
    [
      "original version",
      (v) => {
        v.expectedVersion = 2;
      },
    ],
    [
      "duplicate payment",
      (v) => {
        v.baseline.transactions.push(v.baseline.transactions[0]!);
      },
    ],
    [
      "missing payment",
      (v) => {
        v.baseline.transactions = [];
      },
    ],
    [
      "replaced payment",
      (v) => {
        v.baseline.transactions[0]!.id = id(99);
      },
    ],
    [
      "foreign payment",
      (v) => {
        v.baseline.transactions[0]!.budgetId = id(99);
      },
    ],
    [
      "wrong archive",
      (v) => {
        v.baseline.transactions[0]!.historyId = id(99);
      },
    ],
    [
      "wrong flow",
      (v) => {
        v.baseline.transactions[0]!.flowId = id(99);
      },
    ],
    [
      "wrong schedule",
      (v) => {
        v.baseline.transactions[0]!.scheduleId = id(99);
      },
    ],
    [
      "wrong position",
      (v) => {
        v.baseline.transactions[0]!.position = 2;
      },
    ],
    [
      "payment version limit",
      (v) => {
        v.baseline.transactions[0]!.version = Number.MAX_SAFE_INTEGER;
      },
    ],
    [
      "bank payment",
      (v) => {
        v.baseline.transactions[0]!.source = "bank-reconciled";
      },
    ],
    [
      "receipt payment",
      (v) => {
        v.baseline.transactions[0]!.source = "receipt";
      },
    ],
    [
      "import identity",
      (v) => {
        v.baseline.transactions[0]!.sourceIdentity = id(99);
      },
    ],
    [
      "receipt identity",
      (v) => {
        v.baseline.transactions[0]!.receiptId = id(99);
      },
    ],
    [
      "unapplied payment",
      (v) => {
        v.baseline.transactions[0]!.balanceState = "deferred";
      },
    ],
    [
      "inert payment",
      (v) => {
        v.baseline.transactions[0]!.balanceState = "inert";
      },
    ],
  ];
  it.each(invalid)("rejects %s", (_name, modify) => {
    const value = fixture().intent();
    modify(value);
    expect(historyDeletionIntentSchema.safeParse(value).success).toBe(false);
    expect(() => historyDeletionIntentCommand(value)).toThrow();
  });

  it("does not use account balances, client actor IDs or Undo options as authority", () => {
    const f = fixture();
    for (const patch of [
      { reverseBalance: false },
      { actorId: id(99) },
      { balance: 100 },
      { command: "occurrence.unresolve" },
      { expectedVersion: Number.MAX_SAFE_INTEGER },
      { expectedScopeRevision: Number.MAX_SAFE_INTEGER },
      { expectedScopeRevision: -1 },
      { expectedVersion: 0 },
      { expectedVersion: 1.5 },
      { expectedScopeRevision: "7" },
      { requestId: "invalid" },
    ]) {
      const request = { ...f.command, ...patch };
      expect(historyDeletionCommandSchema.safeParse(request).success).toBe(
        false,
      );
      expect(matchesHistoryDeletionReceipt(request, f.result)).toBe(false);
    }
    expect(historyDeletionCommandSchema.safeParse(f.intent()).success).toBe(
      false,
    );
  });

  it("preserves complete payment sets independently of payment ordering", () => {
    const f = fixture();
    const next = { ...f.archive.items[0]!, id: id(71), amount: 20 };
    f.original.transactionIds.push(next.id);
    f.archive.items.unshift(next);
    f.archive.totalCount = 2;
    expect(f.intent().baseline.transactions.map((row) => row.id)).toEqual([
      id(71),
      id(70),
    ]);
  });
});

describe("committed History deletion correlation", () => {
  it("accepts only the exact request, history, scope and next versions", () => {
    const f = fixture(false);
    expect(historyDeletionResultSchema.parse(f.result)).toEqual(f.result);
    expect(matchesHistoryDeletionReceipt(f.command, f.result)).toBe(true);
    for (const result of [
      null,
      { ...f.result, extra: true },
      { ...f.result, requestId: id(99) },
      { ...f.result, scopeRevision: 7 },
      { ...f.result, scopeRevision: 9 },
      {
        ...f.result,
        entities: [{ kind: "account", entity: f.data.accounts[0] }],
      },
      { ...f.result, deleted: [] },
      { ...f.result, deleted: [f.result.deleted[0], f.result.deleted[0]] },
      ...[
        { id: id(99) },
        { budgetId: id(99) },
        { version: 1 },
        { version: 3 },
        { kind: "flow" },
        { extra: true },
      ].map((patch) => ({
        ...f.result,
        deleted: [{ ...f.result.deleted[0], ...patch }],
      })),
    ])
      expect(matchesHistoryDeletionReceipt(f.command, result)).toBe(false);
  });

  it("accepts revision zero and final safe integer successors without overflow", () => {
    const f = fixture(false);
    expect(
      matchesHistoryDeletionReceipt(
        { ...f.command, expectedScopeRevision: 0 },
        { ...f.result, scopeRevision: 1 },
      ),
    ).toBe(true);
    expect(
      matchesHistoryDeletionReceipt(
        {
          ...f.command,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER - 1,
          expectedVersion: Number.MAX_SAFE_INTEGER - 1,
        },
        {
          ...f.result,
          scopeRevision: Number.MAX_SAFE_INTEGER,
          deleted: [
            { ...f.result.deleted[0], version: Number.MAX_SAFE_INTEGER },
          ],
        },
      ),
    ).toBe(true);
  });
});

describe("known deletion eligibility", () => {
  it.each([false, true])(
    "permits manual original data with payments=%s even after live parents disappear",
    (paid) => {
      const f = fixture(paid);
      expect(historyDeletionBlocker(f.context())).toBeNull();
      f.data.flows = [];
      f.data.accounts = [];
      f.data.categories = [];
      expect(historyDeletionBlocker(f.context())).toBeNull();
    },
  );
  it.each(["history", "revision", "payment"])(
    "explains exhausted %s without allowing an overflowing successor",
    (kind) => {
      const context = fixture().context();
      const candidate = {
        ...context,
        baseline: {
          ...context.baseline,
          history: {
            ...context.baseline.history,
            version: kind === "history" ? Number.MAX_SAFE_INTEGER : 1,
          },
          request: {
            ...context.baseline.request,
            expectedScopeRevision:
              kind === "revision" ? Number.MAX_SAFE_INTEGER : 7,
          },
        },
        transactions: context.transactions.map((row) => ({
          ...row,
          version: kind === "payment" ? Number.MAX_SAFE_INTEGER : 1,
        })),
      };
      expect(historyDeletionBlocker(candidate)).toBe("version-limit");
    },
  );
  it.each([
    { source: "bank-reconciled" as const },
    { source: "receipt" as const },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "deferred" as const },
    { balanceState: "inert" as const },
  ])("explains protected original payment %j", (patch) => {
    const context = fixture().context();
    expect(
      historyDeletionBlocker({
        ...context,
        transactions: context.transactions.map((row) => ({ ...row, ...patch })),
      }),
    ).toBe("protected-payment");
  });
});
