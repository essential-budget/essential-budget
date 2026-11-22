import { describe, expect, it } from "vitest";
import { defaultHistoryCategoryColor } from "../src/category-color.js";
import {
  historyGridRows,
  historyPaymentPresentation,
} from "../src/history-presentation.js";
import { historyViewBaseline } from "../src/history-view.js";
import type { HistoryTransactions } from "../src/history-transactions.js";
import { history, snapshot, payment } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

function fixture(amounts = [25, 50]) {
  const data = snapshot();
  const row = history();
  row.trackActuals = false;
  row.transactionIds = amounts.map((_, index) => id(70 + index));
  data.history = [row];
  const archive: HistoryTransactions = {
    budgetId: data.budgetId,
    permission: "view",
    scopeRevision: data.scopeRevision,
    history: {
      id: row.id,
      version: row.version,
      flowId: row.flowId,
      scheduleId: row.scheduleId,
      position: row.position,
    },
    totalCount: amounts.length,
    items: amounts.map((amount, index) => ({
      ...payment(70 + index, { amount }),
      historyId: row.id,
    })),
  };
  return { data, row, archive };
}

describe("recorded History presentation", () => {
  it.each(["expense", "transfer"] as const)(
    "uses the frozen %s root/child palette independently of live categories",
    (type) => {
      const category = { ...history().categorySnapshot, type, paletteIndex: 3 };
      const child = {
        ...category,
        parent: { id: id(99), name: "Synthetic old parent", iconName: null },
      };
      expect(defaultHistoryCategoryColor(category, false)).toBe("#BA8E06");
      expect(defaultHistoryCategoryColor(category, true)).toBe("#FFC409");
      expect(defaultHistoryCategoryColor(child, false)).toBe("#A78826");
      expect(defaultHistoryCategoryColor(child, true)).toBe("#FFD03A");
      expect(
        defaultHistoryCategoryColor({ ...category, paletteIndex: 11 }, false),
      ).toBe("#BA8E06");
      expect(
        defaultHistoryCategoryColor({ ...category, paletteIndex: null }, false),
      ).toBe("#3880FF");
    },
  );
  it("keeps income root and child colors in both backgrounds", () => {
    const category = {
      ...history().categorySnapshot,
      type: "income",
      paletteIndex: Number.MAX_SAFE_INTEGER,
    };
    const child = {
      ...category,
      parent: { id: id(99), name: "Synthetic old parent", iconName: null },
    };
    expect(defaultHistoryCategoryColor(category, false)).toBe("#0EA774");
    expect(defaultHistoryCategoryColor(category, true)).toBe("#10B981");
    expect(defaultHistoryCategoryColor(child, false)).toBe("#34A17D");
    expect(defaultHistoryCategoryColor(child, true)).toBe("#40C79A");
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "3"])(
    "rejects an invalid recorded palette position %s",
    (paletteIndex) => {
      expect(() =>
        defaultHistoryCategoryColor(
          { ...history().categorySnapshot, paletteIndex },
          false,
        ),
      ).toThrow();
    },
  );
  it("detaches actual row identities, signed amounts, labels, icons and local action dates", () => {
    const row = history();
    row.createdAt = "2026-03-08T04:30:00.000Z";
    row.categorySnapshot.iconName = "basket";
    row.categorySnapshot.paletteIndex = 2;
    const before = structuredClone(row);
    const result = historyGridRows([row], "America/New_York", false)[0]!;
    expect(result).toMatchObject({
      id: row.id,
      amount: -75,
      accountName: "Synthetic original account",
      categoryName: "Synthetic original category",
      iconName: "basket",
      color: "#EB445A",
      actionDate: "2026-03-07",
      dueDate: "2026-01-01",
      paidDate: "2026-01-01",
    });
    expect(row).toEqual(before);
    row.accountSnapshot.name = "Changed outside the view";
    expect(result.accountName).toBe("Synthetic original account");
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.categorySnapshot)).toBe(true);
    expect(historyGridRows([row], "UTC", true)[0]!.actionDate).toBe(
      "2026-03-08",
    );
    expect(historyGridRows([], "UTC", false)).toEqual([]);
    expect(() => historyGridRows([], "Missing/Zone", false)).toThrow();
  });
  it.each([0, 9007199254740991, -9007199254740991])(
    "keeps recorded signed amount %s without reinterpretation",
    (amount) => {
      expect(
        historyGridRows(
          [
            {
              ...history(),
              amount,
              accountId: null,
              categoryId: null,
              flowId: null,
            },
          ],
          "UTC",
          false,
        )[0]!.amount,
      ).toBe(amount);
    },
  );
  it("uses actual archived payments despite the retired tracking flag and changed live definitions", () => {
    const { data, row, archive } = fixture();
    data.categories[0]!.name = "Changed live category";
    data.flows[0]!.schedules[0]!.amount = 999;
    const before = structuredClone(archive);
    const result = historyPaymentPresentation(
      historyViewBaseline(data, row.id),
      archive,
    );
    expect(result).toMatchObject({
      actualAmount: 75,
      plannedAmount: 100,
      recordedAmount: -75,
      splitAmount: true,
      difference: -25,
      progress: { progress: 75, progressTone: "success" },
    });
    expect(result.payments.map((item) => item.id)).toEqual([id(70), id(71)]);
    expect(archive).toEqual(before);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.progress)).toBe(true);
    expect(Object.isFrozen(result.payments)).toBe(true);
  });
  it("falls back to the original schedule budget and keeps empty payments distinct from tracking", () => {
    const { data, row, archive } = fixture([]);
    row.budgetedAmount = null;
    row.trackActuals = true;
    row.amount = -40;
    const result = historyPaymentPresentation(
      historyViewBaseline(data, row.id),
      archive,
    );
    expect(result).toMatchObject({
      actualAmount: 0,
      plannedAmount: 100,
      recordedAmount: -40,
      splitAmount: false,
      difference: -100,
      progress: { progress: 0 },
    });
  });
  it("uses the frozen transfer type to keep one amount field while preserving archived payments", () => {
    const { data, row, archive } = fixture();
    row.categorySnapshot.type = "transfer";
    row.transferSnapshot = {
      ...row.accountSnapshot,
      id: id(99),
      name: "Synthetic old destination",
    };
    row.transferToAccountId = id(99);
    data.categories[0]!.type = "income";
    const result = historyPaymentPresentation(
      historyViewBaseline(data, row.id),
      archive,
    );
    expect(result.splitAmount).toBe(false);
    expect(result.actualAmount).toBe(75);
    expect(result.recordedAmount).toBe(-75);
    expect(result.progress.progressTone).toBe("success");
  });
  it("uses the recorded income type for progress after live category changes", () => {
    const { data, row, archive } = fixture([120]);
    row.categorySnapshot.type = "income";
    row.amount = 120;
    const result = historyPaymentPresentation(
      historyViewBaseline(data, row.id),
      archive,
    );
    expect(result).toMatchObject({
      actualAmount: 120,
      difference: 20,
      splitAmount: true,
      progress: { progress: 120, progressWidth: 100, progressTone: "success" },
    });
  });
  it("keeps protected and inert archived payments inspectable without financial authority", () => {
    const { data, row, archive } = fixture([25]);
    archive.items[0] = {
      ...archive.items[0]!,
      source: "receipt",
      receiptId: id(99),
      balanceState: "inert",
    };
    const result = historyPaymentPresentation(
      historyViewBaseline(data, row.id),
      archive,
    );
    expect(result.actualAmount).toBe(25);
    expect(result.payments[0]!.receiptId).toBe(id(99));
  });
  it("handles zero and maximum-safe totals and refuses aggregate overflow", () => {
    for (const amount of [0, Number.MAX_SAFE_INTEGER]) {
      const { data, row, archive } = fixture([amount]);
      row.budgetedAmount = amount;
      const result = historyPaymentPresentation(
        historyViewBaseline(data, row.id),
        archive,
      );
      expect(result.difference).toBe(0);
      expect(result.actualAmount).toBe(amount);
      expect(result.progress.progress).toBe(amount === 0 ? 0 : 100);
    }
    const { data, row, archive } = fixture([Number.MAX_SAFE_INTEGER, 1]);
    expect(() =>
      historyPaymentPresentation(historyViewBaseline(data, row.id), archive),
    ).toThrow();
  });
  it("rejects an archive from a changed revision before presenting totals", () => {
    const { data, row, archive } = fixture();
    expect(() =>
      historyPaymentPresentation(historyViewBaseline(data, row.id), {
        ...archive,
        scopeRevision: archive.scopeRevision + 1,
      }),
    ).toThrow();
  });
});
