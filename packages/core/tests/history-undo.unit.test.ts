import { describe, expect, it } from "vitest";
import { historyUndoContext, historyUndoIntent } from "../src/history-undo.js";
import type { HistoryTransactions } from "../src/history-transactions.js";
import {
  snapshot,
  history,
  payment,
  metadata,
} from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

function fixture(paid = true) {
  const data = snapshot();
  const original = history();
  original.transactionIds = paid ? [id(70)] : [];
  data.history = [original];
  const flow = data.flows[0]!;
  const schedule = flow.schedules[0]!;
  schedule.resolvedPositions = [1];
  const archive: HistoryTransactions = {
    budgetId: data.budgetId,
    permission: "view",
    scopeRevision: data.scopeRevision,
    history: {
      id: original.id,
      version: original.version,
      flowId: original.flowId,
      scheduleId: original.scheduleId,
      position: original.position,
    },
    totalCount: paid ? 1 : 0,
    items: paid ? [{ ...payment(70), historyId: original.id }] : [],
  };
  const context = () => historyUndoContext(data, original.id, archive);
  return { data, original, flow, schedule, archive, context };
}

describe("original historical undo context", () => {
  it("pins actual original values and parent version without changing financial records", () => {
    const f = fixture();
    const before = structuredClone(f.data);
    const context = f.context();
    expect(context.blocker).toBeNull();
    expect(context.allowsBalanceReversal).toBe(false);
    expect(f.data).toEqual(before);
    f.flow.version = 2;
    f.flow.name = "Later flow";
    f.original.name = "Later history";
    f.archive.items[0]!.amount = 999;
    const intent = historyUndoIntent(id(100), context, true);
    expect(intent).toMatchObject({
      command: "occurrence.unresolve",
      requestId: id(100),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      historyId: id(90),
      expectedVersion: 1,
      reverseBalance: false,
    });
    expect(intent.baseline.history!.name).toBe("Synthetic frozen");
    expect(intent.baseline.transactions).toEqual([
      { ...payment(70), historyId: id(90) },
    ]);
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.isFrozen(context.flow)).toBe(true);
    expect(Object.isFrozen(context.flow!.schedules[0])).toBe(true);
  });

  it.each([false, true])(
    "retains explicit reverseBalance=%s for a payment-free resolution",
    (reverse) => {
      const f = fixture(false);
      expect(f.context().allowsBalanceReversal).toBe(true);
      expect(historyUndoIntent(id(100), f.context(), reverse)).toMatchObject({
        reverseBalance: reverse,
      });
    },
  );

  it.each([false, true])(
    "restores a deletion with paid=%s without offering balance reversal",
    (paid) => {
      const f = fixture(paid);
      f.original.status = "deleted";
      f.schedule.resolvedPositions = [];
      f.schedule.deletedPositions = [1];
      const context = f.context();
      expect(context.blocker).toBeNull();
      expect(context.allowsBalanceReversal).toBe(false);
      expect(historyUndoIntent(id(100), context, true)).toMatchObject({
        reverseBalance: false,
      });
    },
  );

  it("permits changed live amounts, renamed labels and nonaffected timing truncation", () => {
    const f = fixture(false);
    f.schedule.amount = 900;
    f.schedule.endDate = "2026-01-01";
    f.flow.name = "Changed live label";
    f.data.accounts[0]!.name = "Changed account";
    const context = f.context();
    expect(context.blocker).toBeNull();
    expect(context.baseline.history.scheduleSnapshot.amount).toBe(100);
    expect(
      historyUndoIntent(id(100), context, true).baseline.history!.amount,
    ).toBe(-75);
  });

  it("uses current occurrence overrides without replacing historical labels", () => {
    const f = fixture();
    f.flow.accountId = id(99);
    f.flow.categoryId = id(98);
    f.flow.transferToAccountId = id(97);
    f.data.changes = [
      {
        ...metadata,
        id: id(80),
        flowId: f.flow.id,
        scheduleId: f.schedule.id,
        position: 1,
        accountId: id(3),
        categoryId: id(4),
        transferToAccountId: null,
      },
    ];
    expect(f.context().blocker).toBeNull();
    f.data.changes[0]!.position = 2;
    expect(f.context().blocker).toBe("changed-references");
  });

  it("requires both historical transfer accounts and permits their valid original identities", () => {
    const f = fixture(false);
    const destination = {
      ...f.data.accounts[0]!,
      id: id(9),
      name: "Destination",
    };
    f.data.accounts.push(destination);
    f.flow.transferToAccountId = destination.id;
    f.data.categories[0]!.type = "transfer";
    f.original.categorySnapshot.type = "transfer";
    f.original.transferToAccountId = destination.id;
    f.original.transferSnapshot = {
      id: destination.id,
      name: destination.name,
      type: destination.type,
      iconName: destination.iconName,
    };
    expect(f.context().blocker).toBeNull();
    expect(historyUndoIntent(id(100), f.context(), true)).toMatchObject({
      reverseBalance: true,
    });
    f.data.accounts.pop();
    expect(f.context().blocker).toBe("changed-references");
  });

  const blockers: [string, string, (f: ReturnType<typeof fixture>) => void][] =
    [
      [
        "detached parent",
        "missing-parent",
        (f) => {
          f.original.flowId = null;
          f.archive.history.flowId = null;
          f.archive.items[0]!.flowId = null;
        },
      ],
      [
        "missing parent",
        "missing-parent",
        (f) => {
          f.data.flows = [];
        },
      ],
      [
        "missing schedule",
        "missing-parent",
        (f) => {
          f.flow.schedules = [];
        },
      ],
      [
        "history version",
        "version-limit",
        (f) => {
          f.original.version = Number.MAX_SAFE_INTEGER;
          f.archive.history.version = Number.MAX_SAFE_INTEGER;
        },
      ],
      [
        "parent version",
        "version-limit",
        (f) => {
          f.flow.version = Number.MAX_SAFE_INTEGER;
        },
      ],
      [
        "schedule version",
        "version-limit",
        (f) => {
          f.schedule.version = Number.MAX_SAFE_INTEGER;
        },
      ],
      [
        "payment version",
        "version-limit",
        (f) => {
          f.archive.items[0]!.version = Number.MAX_SAFE_INTEGER;
        },
      ],
      [
        "missing marker",
        "missing-marker",
        (f) => {
          f.schedule.resolvedPositions = [];
        },
      ],
      [
        "reset schedule",
        "changed-schedule",
        (f) => {
          f.schedule.monthDays = [2];
        },
      ],
      [
        "truncated position",
        "changed-schedule",
        (f) => {
          f.original.position = 2;
          f.archive.history.position = 2;
          f.archive.items[0]!.position = 2;
          f.schedule.resolvedPositions = [2];
          f.schedule.endDate = "2026-01-01";
        },
      ],
      [
        "account identity",
        "changed-references",
        (f) => {
          f.flow.accountId = id(99);
        },
      ],
      [
        "category identity",
        "changed-references",
        (f) => {
          f.flow.categoryId = id(99);
        },
      ],
      [
        "destination identity",
        "changed-references",
        (f) => {
          f.flow.transferToAccountId = id(99);
        },
      ],
      [
        "missing account",
        "changed-references",
        (f) => {
          f.data.accounts = [];
        },
      ],
      [
        "missing category",
        "changed-references",
        (f) => {
          f.data.categories = [];
        },
      ],
      [
        "category direction",
        "changed-references",
        (f) => {
          f.data.categories[0]!.type = "income";
        },
      ],
      [
        "bank payment",
        "protected-payment",
        (f) => {
          f.archive.items[0]!.source = "bank-reconciled";
        },
      ],
      [
        "source identity",
        "protected-payment",
        (f) => {
          f.archive.items[0]!.sourceIdentity = id(99);
        },
      ],
      [
        "receipt identity",
        "protected-payment",
        (f) => {
          f.archive.items[0]!.receiptId = id(99);
        },
      ],
      [
        "inert payment",
        "protected-payment",
        (f) => {
          f.archive.items[0]!.balanceState = "inert";
        },
      ],
    ];
  it.each(blockers)(
    "refuses %s without preventing historical inspection",
    (_label, reason, modify) => {
      const f = fixture();
      modify(f);
      const context = f.context();
      expect(context.blocker).toBe(reason);
      expect(context.baseline.history.id).toBe(id(90));
      expect(() => historyUndoIntent(id(100), context, true)).toThrow();
    },
  );

  it("rejects malformed request choices and mismatched archived reads", () => {
    const f = fixture();
    expect(() => historyUndoIntent("invalid", f.context(), true)).toThrow();
    expect(() => historyUndoIntent(id(100), f.context(), "true")).toThrow();
    f.archive.scopeRevision++;
    expect(f.context).toThrow();
  });
});
