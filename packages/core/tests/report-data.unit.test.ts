import { describe, expect, it } from "vitest";
import {
  reportDateFacts,
  reportPeriodData,
  upcomingReportExpenses,
} from "../src/report-data.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import { calculateOccurrenceAmounts } from "../src/occurrence-amounts.js";
import { addTime } from "../src/dates.js";
import { snapshot, history, payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const january = { start: "2026-01-01", end: "2026-01-31" };
function open(
  position: number,
  date: string,
  direction: "income" | "expense" | "transfer" = "expense",
  amount = 100,
) {
  const base = projectBudgetOccurrences(snapshot(), {
    from: "2026-01-01",
    until: "2026-01-01",
    locale: "en-US",
  }).openOccurrences[0]!;
  return {
    ...base,
    position,
    dueDate: date,
    payOnDate: date,
    direction,
    transferToAccountId: direction === "transfer" ? id(5) : null,
    ...calculateOccurrenceAmounts({
      amount,
      direction,
      status: "scheduled",
      transactions: [],
      actualAmount: null,
    }),
  };
}
function archived(
  position: number,
  date: string,
  direction: "income" | "expense" | "transfer" = "expense",
  amount = -75,
) {
  return {
    ...history(),
    id: id(100 + position),
    position,
    payOnDate: date,
    dueDate: date,
    amount,
    categorySnapshot: { ...history().categorySnapshot, type: direction },
    transferToAccountId: direction === "transfer" ? id(5) : null,
    transferSnapshot:
      direction === "transfer"
        ? { ...history().accountSnapshot, id: id(5) }
        : null,
    transactionIds: [],
  };
}
function mixed() {
  return {
    openOccurrences: [
      open(2, "2026-01-02", "expense", 200),
      open(1, "2026-01-01", "income", 1000),
      open(3, "2026-01-02", "transfer", 300),
    ],
    history: [
      archived(4, "2026-01-03"),
      {
        ...archived(5, "2026-01-04", "income", 9000),
        status: "deleted" as const,
      },
    ],
  };
}

describe("report date facts", () => {
  it("uses payment dates and frozen history direction, deduplicates incomes and excludes deleted anchors", () => {
    const input = mixed();
    input.openOccurrences.push(open(6, "2026-01-01", "income"));
    input.history.push({
      ...archived(7, "2026-02-01", "income", 500),
      flowId: null,
      accountId: null,
      categoryId: null,
    });
    input.history.push({
      ...archived(8, "2025-12-01", "income", 200),
      status: "deleted",
    });
    expect(reportDateFacts(freeze(input))).toEqual({
      incomeDates: ["2026-01-01", "2026-02-01"],
      earliestEventDate: "2026-01-01",
    });
    expect(input.openOccurrences[0]!.position).toBe(2);
    expect(input.history[2]!.categoryId).toBeNull();
  });
  it("keeps an earlier expense as the earliest date and handles empty/deleted-only data", () => {
    expect(
      reportDateFacts({
        openOccurrences: [
          open(1, "2025-12-01"),
          open(2, "2026-01-01", "income"),
        ],
        history: [],
      }),
    ).toEqual({ earliestEventDate: "2025-12-01", incomeDates: ["2026-01-01"] });
    for (const input of [
      { openOccurrences: [], history: [] },
      {
        openOccurrences: [],
        history: [
          { ...archived(1, "2026-01-01", "income"), status: "deleted" },
        ],
      },
    ])
      expect(reportDateFacts(input)).toEqual({
        earliestEventDate: null,
        incomeDates: [],
      });
  });
});

describe("integer report aggregation", () => {
  it("uses effective open and actual archive amounts, counts deleted/transfer rows without adding them to totals", () => {
    const input = freeze(mixed());
    const actual = reportPeriodData(input, january, "monthly");
    expect(actual).toMatchObject({
      income: 1000,
      expense: 275,
      net: 725,
      eventCount: 5,
    });
    expect(actual.events.map((row) => row.key)).toEqual(
      [1, 2, 3, 4, 5].map((position) => `${id(2)}:${position}`),
    );
    expect(
      actual.events.find(
        (row) => row.kind === "history" && row.status === "resolved",
      ),
    ).toMatchObject({ history: input.history[0] });
    expect(
      actual.bins.map((bin) => [
        bin.start,
        bin.end,
        bin.income,
        bin.expense,
        bin.eventCount,
      ]),
    ).toEqual([
      ["2026-01-01", "2026-01-07", 1000, 275, 5],
      ["2026-01-08", "2026-01-14", 0, 0, 0],
      ["2026-01-15", "2026-01-21", 0, 0, 0],
      ["2026-01-22", "2026-01-28", 0, 0, 0],
      ["2026-01-29", "2026-01-31", 0, 0, 0],
    ]);
  });
  it("preserves overpayment aggregation instead of using remaining or balance projection", () => {
    const initial = snapshot();
    initial.openTransactions = [payment(80, { amount: 250 })];
    const projection = projectBudgetOccurrences(initial, {
      from: "2026-01-01",
      until: "2026-01-01",
      locale: "en-US",
    });
    const actual = reportPeriodData(
      projection,
      { start: "2026-01-01", end: "2026-01-01" },
      "daily",
    );
    expect(projection.openOccurrences[0]).toMatchObject({
      effectiveAmount: -250,
      remainingAmount: 0,
      projectedAmount: 0,
    });
    expect(actual).toMatchObject({
      income: 0,
      expense: 250,
      net: -250,
      eventCount: 1,
    });
  });
  it("uses inclusive payment-date endpoints rather than original due dates", () => {
    const events = [
      open(1, "2025-12-31"),
      open(2, january.start),
      open(3, january.end),
      open(4, "2026-02-01"),
    ];
    events[1]!.dueDate = "2026-02-01";
    events[3]!.dueDate = january.start;
    const actual = reportPeriodData(
      { openOccurrences: events, history: [] },
      january,
      "monthly",
    );
    expect(actual.events.map((event) => event.key)).toEqual([
      `${id(2)}:2`,
      `${id(2)}:3`,
    ]);
    expect(actual.bins.at(-1)).toMatchObject({
      start: "2026-01-29",
      end: january.end,
      expense: 100,
    });
  });
  it("retains different schedules at the same ordinal and stable same-day ordering", () => {
    const second = { ...open(1, january.start), scheduleId: id(9) };
    const actual = reportPeriodData(
      { openOccurrences: [second, open(1, january.start)], history: [] },
      january,
      "monthly",
    );
    expect(actual.events.map((row) => row.key)).toEqual([
      `${id(2)}:1`,
      `${id(9)}:1`,
    ]);
    expect(actual.expense).toBe(200);
  });
  it.each([
    [{ start: "2024-02-29", end: "2024-02-29" }, "daily", 1],
    [{ start: "2026-03-08", end: "2026-03-14" }, "weekly", 7],
    [{ start: "2024-02-01", end: "2024-02-29" }, "monthly", 5],
    [{ start: "2026-04-01", end: "2026-06-30" }, "quarterly", 13],
    [{ start: "2024-01-01", end: "2024-12-31" }, "yearly", 12],
    [{ start: "9999-12-01", end: "9999-12-31" }, "monthly", 5],
    [{ start: "0001-01-01", end: "0001-12-31" }, "yearly", 12],
  ])("fills every calendar bin for %j / %s", (range, period, count) => {
    const actual = reportPeriodData(
      { openOccurrences: [], history: [] },
      range,
      period,
    );
    expect(actual.bins).toHaveLength(count);
    expect(actual.bins[0]!.start).toBe(range.start);
    expect(actual.bins.at(-1)!.end).toBe(range.end);
    for (let n = 0; n < actual.bins.length; n++) {
      const bin = actual.bins[n]!;
      expect(bin).toMatchObject({
        income: 0,
        expense: 0,
        net: 0,
        eventCount: 0,
        events: [],
      });
      if (n > 0)
        expect(bin.start).toBe(addTime(actual.bins[n - 1]!.end, 1, "day"));
    }
  });
  it("shows only occupied pay-period days until more than fifteen distinct dates exist", () => {
    const events = Array.from({ length: 15 }, (_, n) =>
      open(n + 1, addTime(january.start, n, "day")),
    );
    events.push(open(16, january.start));
    const actual = reportPeriodData(
      { openOccurrences: events, history: [] },
      january,
      "payperiod",
    );
    expect(actual.bins).toHaveLength(15);
    expect(actual.bins[0]).toMatchObject({
      start: january.start,
      end: january.start,
      expense: 200,
      eventCount: 2,
    });
    expect(actual.bins[14]).toMatchObject({
      start: "2026-01-15",
      end: "2026-01-15",
    });
    expect(
      reportPeriodData(
        { openOccurrences: [], history: [] },
        january,
        "payperiod",
      ).bins,
    ).toEqual([]);
  });
  it("groups longer pay-period data into occupied weeks anchored at the range start and clamps the final bin", () => {
    const range = { start: "2026-01-01", end: "2026-01-16" };
    const events = Array.from({ length: 16 }, (_, n) =>
      open(n + 1, addTime(range.start, n, "day")),
    );
    const actual = reportPeriodData(
      { openOccurrences: events, history: [] },
      range,
      "payperiod",
    );
    expect(
      actual.bins.map((bin) => [
        bin.start,
        bin.end,
        bin.expense,
        bin.eventCount,
      ]),
    ).toEqual([
      ["2026-01-01", "2026-01-07", 700, 7],
      ["2026-01-08", "2026-01-14", 700, 7],
      ["2026-01-15", "2026-01-16", 200, 2],
    ]);
    expect(actual.expense).toBe(1600);
    expect(actual.bins.map((bin) => bin.weekNumber)).toEqual([1, 2, 3]);
    const sparse = [
      ...Array.from({ length: 8 }, (_, n) =>
        open(n + 1, addTime(january.start, n, "day")),
      ),
      ...Array.from({ length: 8 }, (_, n) =>
        open(n + 9, addTime(january.start, 23 + n, "day")),
      ),
    ];
    expect(
      reportPeriodData(
        { openOccurrences: sparse, history: [] },
        january,
        "payperiod",
      ).bins.map((bin) => bin.weekNumber),
    ).toEqual([1, 2, 4, 5]);
  });
  it("does not materialize empty weeks across sparse ancient pay periods", () => {
    const events = Array.from({ length: 16 }, (_, n) =>
      open(n + 1, `9999-12-${String(n + 16).padStart(2, "0")}`),
    );
    const actual = reportPeriodData(
      { openOccurrences: events, history: [] },
      { start: "0001-01-01", end: "9999-12-31" },
      "payperiod",
    );
    expect(actual.bins.length).toBeLessThanOrEqual(4);
    expect(actual.bins.at(-1)!.end).toBe("9999-12-31");
    expect(actual.eventCount).toBe(16);
  });
  it("keeps exact safe-boundary totals and refuses overflowing component totals even if net would cancel", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const balanced = {
      openOccurrences: [
        open(1, january.start, "income", maximum),
        open(2, january.start, "expense", maximum),
      ],
      history: [],
    };
    expect(reportPeriodData(balanced, january, "monthly")).toMatchObject({
      income: maximum,
      expense: maximum,
      net: 0,
    });
    expect(() =>
      reportPeriodData(
        {
          ...balanced,
          openOccurrences: [
            ...balanced.openOccurrences,
            open(3, january.start, "income", 1),
          ],
        },
        january,
        "monthly",
      ),
    ).toThrow("amount_overflow");
  });
  it("preserves ten years of synthetic identities and totals through sparse pay-period and calendar bins", () => {
    const template = open(1, "2020-01-01");
    const openOccurrences = Array.from({ length: 100 }, (_, schedule) =>
      Array.from({ length: 120 }, (_, month) => {
        const date = addTime("2020-01-01", month, "month");
        return {
          ...template,
          flowId: id(1000 + schedule),
          scheduleId: id(3000 + schedule),
          position: month + 1,
          dueDate: date,
          payOnDate: date,
        };
      }),
    ).flat();
    const input = freeze({ openOccurrences, history: [] });
    const all = reportPeriodData(
      input,
      { start: "2020-01-01", end: "2029-12-31" },
      "payperiod",
    );
    expect(all).toMatchObject({
      income: 0,
      expense: 1200000,
      net: -1200000,
      eventCount: 12000,
    });
    expect(all.bins).toHaveLength(120);
    expect(
      new Set(all.bins.flatMap((bin) => bin.events.map((event) => event.key)))
        .size,
    ).toBe(12000);
    expect(all.bins.reduce((sum, bin) => sum + bin.expense, 0)).toBe(1200000);
    const year = reportPeriodData(
      input,
      { start: "2024-01-01", end: "2024-12-31" },
      "yearly",
    );
    expect(year).toMatchObject({ expense: 120000, eventCount: 1200 });
    expect(year.bins).toHaveLength(12);
    expect(
      year.bins.every((bin) => bin.expense === 10000 && bin.eventCount === 100),
    ).toBe(true);
  });
  it("refuses invalid input, duplicate open/archive keys, repeated archive IDs and noncanonical calendar ranges", () => {
    const duplicate = open(1, january.start);
    const invalid = [
      null,
      { openOccurrences: [duplicate, duplicate], history: [] },
      { openOccurrences: [duplicate], history: [archived(1, january.start)] },
      {
        openOccurrences: [],
        history: [
          archived(1, january.start),
          { ...archived(2, january.start), id: id(101) },
        ],
      },
    ];
    for (const input of invalid) {
      expect(() => reportDateFacts(input)).toThrow();
      expect(() => reportPeriodData(input, january, "monthly")).toThrow();
    }
    expect(() =>
      reportPeriodData(
        mixed(),
        { start: january.start, end: "2026-01-30" },
        "monthly",
      ),
    ).toThrow("invalid_input");
    expect(() =>
      reportPeriodData(
        mixed(),
        { start: "2026-01-02", end: january.end },
        "monthly",
      ),
    ).toThrow("invalid_input");
    expect(() =>
      reportPeriodData(
        mixed(),
        { start: january.end, end: january.start },
        "monthly",
      ),
    ).toThrow();
    expect(() => reportPeriodData(mixed(), january, "fortnight")).toThrow();
  });
});

describe("upcoming report expenses", () => {
  const options = {
    range: { start: "2026-01-04", end: "2026-01-31" },
    today: "2026-01-04",
    offset: 0,
  };
  it("includes overdue open expenses in the current period and preserves actual edit identities", () => {
    const input = {
      openOccurrences: [
        open(7, "2026-02-01"),
        open(6, "2026-01-12"),
        open(5, "2026-01-11"),
        open(4, "2026-01-08"),
        open(3, "2026-01-07"),
        open(2, "2026-01-04"),
        open(1, "2025-12-01"),
        open(8, "2026-01-05", "income"),
        open(9, "2026-01-05", "transfer"),
      ],
      history: [
        archived(10, "2026-01-05"),
        { ...archived(11, "2026-01-05"), status: "deleted" },
      ],
    };
    const actual = upcomingReportExpenses(freeze(input), options);
    expect(
      actual.bills.map((bill) => [bill.key, bill.daysUntil, bill.urgency]),
    ).toEqual([
      [`${id(2)}:1`, -34, "overdue"],
      [`${id(2)}:2`, 0, "critical"],
      [`${id(2)}:3`, 3, "critical"],
      [`${id(2)}:4`, 4, "warning"],
      [`${id(2)}:5`, 7, "warning"],
      [`${id(2)}:6`, 8, "normal"],
    ]);
    expect(actual).toMatchObject({
      totalAmount: 600,
      averageAmount: 100,
      largestAmount: 100,
      criticalCount: 2,
    });
    expect(actual.bills[0]).toMatchObject({
      kind: "occurrence",
      occurrence: input.openOccurrences[6],
    });
  });
  it("excludes out-of-range overdue expenses for noncurrent offsets and uses adjusted payment dates", () => {
    const moved = { ...open(2, "2026-01-06"), dueDate: "2025-12-01" };
    const actual = upcomingReportExpenses(
      { openOccurrences: [open(1, "2025-12-01"), moved], history: [] },
      { ...options, offset: -1 },
    );
    expect(actual.bills).toHaveLength(1);
    expect(actual.bills[0]).toMatchObject({ key: `${id(2)}:2`, daysUntil: 2 });
  });
  it("rounds averages in integer minor units and retains zero amounts", () => {
    const actual = upcomingReportExpenses(
      {
        openOccurrences: [
          open(1, "2026-01-05", "expense", 0),
          open(2, "2026-01-06", "expense", 3),
        ],
        history: [],
      },
      options,
    );
    expect(actual).toMatchObject({
      totalAmount: 3,
      averageAmount: 2,
      largestAmount: 3,
      criticalCount: 2,
    });
    expect(actual.bills[0]!.amount).toBe(0);
    const large = upcomingReportExpenses(
      {
        openOccurrences: [
          open(1, "2026-01-05", "expense", Number.MAX_SAFE_INTEGER),
          open(2, "2026-01-06", "expense", 0),
        ],
        history: [],
      },
      options,
    );
    expect(large.averageAmount).toBe(4503599627370496);
  });
  it("returns exact zero summaries for empty data and refuses malformed dates/options or overflowing totals", () => {
    const empty = { openOccurrences: [], history: [] };
    expect(upcomingReportExpenses(empty, options)).toEqual({
      bills: [],
      totalAmount: 0,
      criticalCount: 0,
      averageAmount: 0,
      largestAmount: 0,
    });
    for (const invalid of [
      null,
      { ...options, today: "2026-02-29" },
      { ...options, offset: 0.5 },
      { ...options, extra: true },
    ])
      expect(() => upcomingReportExpenses(empty, invalid)).toThrow();
    expect(() =>
      upcomingReportExpenses(
        {
          openOccurrences: [
            open(1, "2026-01-05", "expense", Number.MAX_SAFE_INTEGER),
            open(2, "2026-01-06", "expense", 1),
          ],
          history: [],
        },
        options,
      ),
    ).toThrow("amount_overflow");
  });
});
