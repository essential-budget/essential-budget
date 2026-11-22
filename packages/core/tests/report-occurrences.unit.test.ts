import { describe, expect, it } from "vitest";
import { projectBudgetReportOccurrences } from "../src/report-occurrences.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import {
  snapshot,
  metadata,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { id, freeze } from "./fixtures.js";

const range = { start: "2026-02-01", end: "2026-02-28" };
function change(position: number, payOnDate?: string) {
  return {
    ...metadata,
    id: id(100 + position),
    flowId: id(1),
    scheduleId: id(2),
    position,
    ...(payOnDate === undefined ? { name: "Changed name" } : { payOnDate }),
  };
}

describe("complete payment-date report selection", () => {
  it("selects inclusive range endpoints and retains the existing shared financial amounts", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.monthDays = [1, 28];
    data.openTransactions = [
      payment(80, { position: 3, amount: 25, date: range.start }),
    ];
    const result = projectBudgetReportOccurrences(freeze(data), range, "en-US");
    expect(result.openOccurrences.map((row) => row.payOnDate)).toEqual([
      range.start,
      range.end,
    ]);
    const expected = projectBudgetOccurrences(data, {
      from: range.start,
      until: range.end,
      locale: "en-US",
    });
    expect(result.openOccurrences).toEqual(expected.openOccurrences);
    expect(result.openOccurrences[0]).toMatchObject({
      plannedAmount: -100,
      transactionTotal: 25,
      remainingAmount: -75,
    });
    expect(result).toMatchObject({
      budgetId: data.budgetId,
      scopeRevision: 7,
      range,
      history: [],
    });
    expect(data.accounts[0]!.balance).toBe(1000);
  });

  it("includes moved-in ordinals from either side, excludes moved-out rows and deduplicates selected originals", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.monthDays = [1, 15];
    data.changes = [
      change(1, "2026-02-03"),
      change(2, "2026-01-31"),
      change(3, "2026-01-31"),
      change(4, "2026-02-16"),
      change(5, "2026-02-28"),
      change(6, "2026-03-02"),
      change(7),
    ];
    const result = projectBudgetReportOccurrences(freeze(data), range, "es-ES");
    expect(
      result.openOccurrences.map((row) => [
        row.position,
        row.dueDate,
        row.payOnDate,
      ]),
    ).toEqual([
      [1, "2026-01-01", "2026-02-03"],
      [4, "2026-02-15", "2026-02-16"],
      [5, "2026-03-01", "2026-02-28"],
    ]);
    expect(
      new Set(
        result.openOccurrences.map(
          (row) => `${row.scheduleId}:${row.position}`,
        ),
      ).size,
    ).toBe(3);
  });

  it("retains distinct schedules at the same ordinal", () => {
    const data = snapshot();
    const first = data.flows[0]!.schedules[0]!;
    first.startDate = range.start;
    first.monthDays = [1];
    data.flows[0]!.schedules.push({ ...first, id: id(50), amount: 200 });
    const result = projectBudgetReportOccurrences(data, range, "en-US");
    expect(
      result.openOccurrences.map((row) => [
        row.scheduleId,
        row.position,
        row.plannedAmount,
      ]),
    ).toEqual([
      [id(2), 1, -100],
      [id(50), 1, -200],
    ]);
  });

  it("preserves archived payment dates and frozen identity without regenerating a closed ordinal", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.monthDays = [1];
    const recorded = { ...history(), payOnDate: range.start };
    data.history = [recorded];
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    data.changes = [change(1, "2026-02-20")];
    const result = projectBudgetReportOccurrences(freeze(data), range, "en-US");
    expect(result.history).toEqual([recorded]);
    expect(result.history[0]!.accountSnapshot.name).toBe(
      "Synthetic original account",
    );
    expect(result.openOccurrences.map((row) => row.position)).toEqual([2]);
    expect(result.history[0]!.amount).toBe(-75);
  });

  it("keeps deleted archives and filters history by payment date independently of original due dates", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.monthDays = [1];
    const make = (position: number, payOnDate: string) => ({
      ...history(),
      id: id(90 + position),
      position,
      status: "deleted" as const,
      payOnDate,
      dueDate: `2026-${String(position).padStart(2, "0")}-01`,
      transactionIds: [],
      amount: 0,
    });
    data.history = [
      make(1, "2026-01-31"),
      make(2, "2026-03-01"),
      make(3, range.end),
    ];
    data.flows[0]!.schedules[0]!.deletedPositions = [1, 2, 3];
    const result = projectBudgetReportOccurrences(data, range, "en-US");
    expect(result.history).toEqual([data.history[2]]);
    expect(result.openOccurrences).toEqual([]);
  });

  it("retains history after all live parents are removed without matching replacement names", () => {
    const data = snapshot();
    data.flows = [];
    data.accounts = [];
    data.categories = [];
    const recorded = {
      ...history(),
      flowId: null,
      accountId: null,
      categoryId: null,
      payOnDate: range.start,
    };
    data.history = [recorded];
    const result = projectBudgetReportOccurrences(data, range, "en-US");
    expect(result.history).toEqual([recorded]);
    expect(result.openOccurrences).toEqual([]);
  });

  it("projects a narrow late range of an ancient dense schedule without materializing prior history", () => {
    const data = snapshot();
    const schedule = data.flows[0]!.schedules[0]!;
    schedule.startDate = "0001-01-01";
    schedule.monthDays = Array.from({ length: 32 }, (_, index) => index + 1);
    const result = projectBudgetReportOccurrences(
      data,
      { start: "9999-12-30", end: "9999-12-31" },
      "en-US",
    );
    expect(
      result.openOccurrences.map((row) => [row.position, row.payOnDate]),
    ).toEqual([
      [9999 * 12 * 32 - 2, "9999-12-30"],
      [9999 * 12 * 32 - 1, "9999-12-31"],
      [9999 * 12 * 32, "9999-12-31"],
    ]);
  });

  it("accepts a viewer's coherent empty read without creating writable state", () => {
    const data = snapshot();
    data.flows = [];
    const result = projectBudgetReportOccurrences(data, range, "en-US");
    expect(result).toEqual({
      budgetId: data.budgetId,
      scopeRevision: 7,
      range,
      openOccurrences: [],
      history: [],
    });
    expect("permission" in result).toBe(false);
  });

  it("preserves every identity and financial total across a ten-year synthetic budget", () => {
    const data = snapshot();
    const base = data.flows[0]!;
    const timing = base.schedules[0]!;
    if (timing.kind !== "monthly") throw new Error("Expected monthly fixture");
    data.flows = Array.from({ length: 100 }, (_, index) => {
      const flowId = id(1000 + index);
      return {
        ...base,
        id: flowId,
        name: `Synthetic ${index}`,
        schedules: [
          {
            ...timing,
            id: id(3000 + index),
            flowId,
            monthDays: [1],
            startDate: "2020-01-01",
          },
        ],
      };
    });
    const result = projectBudgetReportOccurrences(
      freeze(data),
      { start: "2020-01-01", end: "2029-12-31" },
      "en-US",
    );
    expect(result.openOccurrences).toHaveLength(12000);
    expect(
      new Set(
        result.openOccurrences.map(
          (row) => `${row.scheduleId}:${row.position}`,
        ),
      ).size,
    ).toBe(12000);
    expect(
      result.openOccurrences.reduce((sum, row) => sum + row.effectiveAmount, 0),
    ).toBe(-1200000);
    expect(result.openOccurrences[0]!.payOnDate).toBe("2020-01-01");
    expect(result.openOccurrences.at(-1)!.payOnDate).toBe("2029-12-01");
    expect(result.history).toEqual([]);
  });

  it("rejects malformed snapshots, foreign rows and invalid ranges before publication", () => {
    const data = snapshot();
    expect(() =>
      projectBudgetReportOccurrences(null, range, "en-US"),
    ).toThrow();
    expect(() =>
      projectBudgetReportOccurrences(
        { ...data, budgetId: id(999) },
        range,
        "en-US",
      ),
    ).toThrow();
    for (const invalid of [
      null,
      { start: range.end, end: range.start },
      { start: "2026-02-29", end: "2026-03-01" },
      { ...range, extra: true },
    ])
      expect(() =>
        projectBudgetReportOccurrences(data, invalid, "en-US"),
      ).toThrow();
  });
});
