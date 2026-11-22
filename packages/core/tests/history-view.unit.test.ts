import { describe, expect, it } from "vitest";
import {
  freezeHistoryEntity,
  historyViewBaseline,
  historyViewPayments,
} from "../src/history-view.js";
import type { HistoryTransactions } from "../src/history-transactions.js";
import { snapshot, history, payment } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

function fixture() {
  const data = snapshot();
  const original = history();
  data.history = [original];
  data.flows[0]!.schedules[0]!.resolvedPositions = [1];
  const archived: HistoryTransactions = {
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
    totalCount: 1,
    items: [{ ...payment(70), historyId: original.id }],
  };
  return { data, original, archived };
}

describe("frozen historical view context", () => {
  it("pins recorded labels and exact archived read identity independently of live labels", () => {
    const { data, original } = fixture();
    const before = structuredClone(data);
    const result = historyViewBaseline(data, original.id);
    expect(result.request).toEqual({
      budgetId: data.budgetId,
      historyId: original.id,
      expectedVersion: 1,
      expectedScopeRevision: 7,
    });
    expect(result.history).toEqual(original);
    expect(result.history.name).toBe("Synthetic frozen");
    expect(result.history.accountSnapshot.name).toBe(
      "Synthetic original account",
    );
    expect(result.history.categorySnapshot.name).toBe(
      "Synthetic original category",
    );
    expect(data).toEqual(before);
    data.history[0]!.name = "Later recorded name";
    data.accounts[0]!.name = "Later current account";
    data.history[0]!.transactionIds.push(id(71));
    expect(result.history.name).toBe("Synthetic frozen");
    expect(result.history.transactionIds).toEqual([id(70)]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.request)).toBe(true);
  });

  it("retains detached historical references without requiring a current parent or live labels", () => {
    const { data, original } = fixture();
    original.flowId = null;
    original.accountId = null;
    original.categoryId = null;
    data.flows = [];
    data.accounts = [];
    data.categories = [];
    const result = historyViewBaseline(data, original.id);
    expect(result.history.flowId).toBeNull();
    expect(result.history.scheduleSnapshot.flowId).toBe(id(1));
    expect(result.history.accountSnapshot.id).toBe(id(3));
    expect(result.history.categorySnapshot.id).toBe(id(4));
  });

  it.each(["resolved", "deleted"] as const)(
    "preserves %s and every original financial/date value",
    (status) => {
      const original = history();
      original.status = status;
      original.amount = -Number.MAX_SAFE_INTEGER;
      original.budgetedAmount = 0;
      original.paidDate = null;
      original.description = "  Recorded notes  ";
      original.transactionIds = [];
      expect(freezeHistoryEntity(original)).toEqual(original);
    },
  );

  it("deeply freezes monthly timing, ancestor labels and transfer snapshots", () => {
    const original = history();
    original.categorySnapshot.parent = {
      id: id(8),
      name: "Recorded parent",
      iconName: "folder",
    };
    original.categorySnapshot.type = "transfer";
    original.transferToAccountId = id(9);
    original.transferSnapshot = {
      id: id(9),
      name: "Recorded destination",
      type: "savings",
      iconName: "wallet",
    };
    const result = freezeHistoryEntity(original);
    for (const value of [
      result,
      result.accountSnapshot,
      result.categorySnapshot,
      result.categorySnapshot.parent,
      result.transferSnapshot,
      result.scheduleSnapshot,
      result.scheduleSnapshot.timing,
      result.transactionIds,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    expect(result.scheduleSnapshot.timing.kind).toBe("monthly");
    if (result.scheduleSnapshot.timing.kind !== "monthly")
      throw Error("monthly fixture");
    expect(Object.isFrozen(result.scheduleSnapshot.timing.monthDays)).toBe(
      true,
    );
    original.categorySnapshot.parent.name = "Changed";
    original.transferSnapshot.name = "Changed";
    expect(result.categorySnapshot.parent!.name).toBe("Recorded parent");
    expect(result.transferSnapshot!.name).toBe("Recorded destination");
  });

  it("deeply freezes weekly timing and preserves one-time timing", () => {
    const original = history();
    original.scheduleSnapshot.timing = {
      kind: "weekly",
      startDate: "2026-01-01",
      endDate: null,
      startingPosition: 1,
      intervalEvery: 1,
      weekdays: [1, 7],
    };
    const weekly = freezeHistoryEntity(original);
    if (weekly.scheduleSnapshot.timing.kind !== "weekly")
      throw Error("weekly fixture");
    expect(Object.isFrozen(weekly.scheduleSnapshot.timing.weekdays)).toBe(true);
    original.scheduleSnapshot.timing.weekdays.push(3);
    expect(weekly.scheduleSnapshot.timing.weekdays).toEqual([1, 7]);
    original.scheduleSnapshot.timing = {
      kind: "one-time",
      oneTimeDate: "2026-01-01",
      endDate: null,
      startingPosition: 1,
    };
    expect(freezeHistoryEntity(original).scheduleSnapshot.timing).toEqual(
      original.scheduleSnapshot.timing,
    );
  });

  it("refuses malformed originals, malformed IDs, foreign scopes and missing history", () => {
    const { data, original } = fixture();
    expect(() => historyViewBaseline(data, id(99))).toThrow();
    expect(() => historyViewBaseline(data, "invalid")).toThrow();
    expect(() =>
      historyViewBaseline(
        { ...data, history: [{ ...original, budgetId: id(99) }] },
        original.id,
      ),
    ).toThrow();
    expect(() => freezeHistoryEntity({ ...original, amount: 1.5 })).toThrow();
    expect(() => freezeHistoryEntity({ ...original, extra: true })).toThrow();
  });
});

describe("pinned complete archived payments", () => {
  it("copies and freezes real originals without mutating the archive or normalizing values", () => {
    const { data, original, archived } = fixture();
    archived.items[0]!.description = "  original  ";
    const before = structuredClone(archived);
    const payments = historyViewPayments(
      historyViewBaseline(data, original.id),
      archived,
    );
    expect(payments).toEqual(before.items);
    expect(archived).toEqual(before);
    expect(Object.isFrozen(payments)).toBe(true);
    expect(Object.isFrozen(payments[0])).toBe(true);
    archived.items[0]!.description = "later";
    expect(payments[0]!.description).toBe("  original  ");
  });

  it("allows empty archives and archives larger than one transport page", () => {
    const { data, original, archived } = fixture();
    original.transactionIds = [];
    archived.items = [];
    archived.totalCount = 0;
    expect(
      historyViewPayments(historyViewBaseline(data, original.id), archived),
    ).toEqual([]);
    archived.items = Array.from({ length: 105 }, (_, index) => ({
      ...payment(70 + index),
      historyId: original.id,
    }));
    original.transactionIds = archived.items.map((row) => row.id);
    archived.totalCount = 105;
    expect(
      historyViewPayments(historyViewBaseline(data, original.id), archived),
    ).toHaveLength(105);
  });

  it("preserves protected payments and detached parents for inspection", () => {
    const { data, original, archived } = fixture();
    original.flowId = null;
    archived.history.flowId = null;
    archived.items[0] = {
      ...archived.items[0]!,
      flowId: null,
      source: "bank-reconciled",
      sourceIdentity: id(97),
      receiptId: id(98),
      balanceState: "inert",
      version: Number.MAX_SAFE_INTEGER,
    };
    expect(
      historyViewPayments(historyViewBaseline(data, original.id), archived),
    ).toEqual(archived.items);
  });

  const changes: [string, (archive: HistoryTransactions) => void][] = [
    [
      "budget",
      (a) => {
        a.budgetId = id(99);
      },
    ],
    [
      "revision",
      (a) => {
        a.scopeRevision++;
      },
    ],
    [
      "history ID",
      (a) => {
        a.history.id = id(99);
      },
    ],
    [
      "history version",
      (a) => {
        a.history.version++;
      },
    ],
    [
      "parent",
      (a) => {
        a.history.flowId = id(99);
      },
    ],
    [
      "schedule",
      (a) => {
        a.history.scheduleId = id(99);
      },
    ],
    [
      "position",
      (a) => {
        a.history.position++;
      },
    ],
    [
      "count",
      (a) => {
        a.totalCount++;
      },
    ],
    [
      "duplicate payment",
      (a) => {
        a.items.push({ ...a.items[0]! });
        a.totalCount++;
      },
    ],
    [
      "missing payment",
      (a) => {
        a.items = [];
        a.totalCount = 0;
      },
    ],
    [
      "substituted payment",
      (a) => {
        a.items[0]!.id = id(99);
      },
    ],
    [
      "payment budget",
      (a) => {
        a.items[0]!.budgetId = id(99);
      },
    ],
    [
      "payment history",
      (a) => {
        a.items[0]!.historyId = null;
      },
    ],
    [
      "payment parent",
      (a) => {
        a.items[0]!.flowId = id(99);
      },
    ],
    [
      "payment schedule",
      (a) => {
        a.items[0]!.scheduleId = id(99);
      },
    ],
    [
      "payment position",
      (a) => {
        a.items[0]!.position++;
      },
    ],
    [
      "invalid payment amount",
      (a) => {
        a.items[0]!.amount = 0.5;
      },
    ],
  ];
  it.each(changes)(
    "refuses a mismatched %s without partial publication",
    (_name, change) => {
      const { data, original, archived } = fixture();
      const baseline = historyViewBaseline(data, original.id);
      change(archived);
      expect(() => historyViewPayments(baseline, archived)).toThrow();
      expect(baseline.history).toEqual(original);
    },
  );
});
