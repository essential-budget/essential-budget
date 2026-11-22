import { afterEach, describe, expect, it, vi } from "vitest";
import {
  reportNavigation,
  reportBalanceNavigation,
} from "../src/report-navigation.js";
import * as periods from "../src/report-periods.js";
import { DomainError } from "../src/primitives.js";
import { reportDateFacts, upcomingReportExpenses } from "../src/report-data.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import { calculateOccurrenceAmounts } from "../src/occurrence-amounts.js";
import { snapshot, history, payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const options = { period: "monthly", baseDate: "2026-06-15", offset: 0 };
const empty = { openOccurrences: [], history: [] };
function event(
  position: number,
  date: string,
  direction: "income" | "expense" | "transfer" = "expense",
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
      amount: 100,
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
  direction: "income" | "expense" = "expense",
) {
  return {
    ...history(),
    id: id(100 + position),
    position,
    dueDate: date,
    payOnDate: date,
    categorySnapshot: { ...history().categorySnapshot, type: direction },
    transactionIds: [],
  };
}
afterEach(() => vi.restoreAllMocks());

describe("report navigation", () => {
  it("returns exact adjacent calendar ranges and disables empty navigation", () => {
    expect(reportNavigation(freeze(empty), options)).toEqual({
      range: { start: "2026-06-01", end: "2026-06-30" },
      previousRange: { start: "2026-05-01", end: "2026-05-31" },
      nextRange: { start: "2026-07-01", end: "2026-07-31" },
      canNavigatePrevious: false,
      canNavigateNext: false,
    });
  });
  it("permits navigation through gaps to retained archives beyond the removed five-year cutoff", () => {
    const input = {
      ...empty,
      history: [
        {
          ...archived(1, "2010-03-05"),
          accountId: null,
          categoryId: null,
          flowId: null,
        },
      ],
    };
    const actual = reportNavigation(freeze(input), {
      ...options,
      period: "yearly",
      offset: -10,
    });
    expect(actual).toMatchObject({
      range: { start: "2016-01-01", end: "2016-12-31" },
      previousRange: { start: "2015-01-01", end: "2015-12-31" },
      canNavigatePrevious: true,
      canNavigateNext: false,
    });
    expect(input.history[0]!.accountId).toBeNull();
  });
  it("includes the previous inclusive endpoint but stops before the earliest retained data", () => {
    for (const [date, expected] of [
      ["2026-05-31", true],
      ["2026-06-01", false],
    ] as const)
      expect(
        reportNavigation(
          { ...empty, openOccurrences: [event(1, date)] },
          options,
        ).canNavigatePrevious,
      ).toBe(expected);
    expect(
      reportNavigation(
        {
          ...empty,
          history: [{ ...archived(1, "2010-01-01"), status: "deleted" }],
        },
        options,
      ).canNavigatePrevious,
    ).toBe(false);
  });
  it("uses all retained data for previous navigation even when the next-data filter is unresolved expenses", () => {
    const input = { ...empty, history: [archived(1, "2026-05-10", "income")] };
    expect(
      reportNavigation(input, { ...options, dataType: "unresolved-expenses" })
        .canNavigatePrevious,
    ).toBe(true);
  });
  it("keeps the unresolved chart's previous control at the current period and permits return through empty data", () => {
    const previousMode = "current";
    const old = { ...empty, openOccurrences: [event(1, "2010-01-01")] };
    expect(
      reportNavigation(old, { ...options, previousMode }).canNavigatePrevious,
    ).toBe(false);
    expect(
      reportNavigation(empty, { ...options, previousMode, offset: 1 })
        .canNavigatePrevious,
    ).toBe(true);
    expect(
      reportNavigation(old, { ...options, previousMode, offset: -1 })
        .canNavigatePrevious,
    ).toBe(false);
  });
  it("keeps full-budget pay-period anchors while filtered candidates determine future availability", () => {
    const expense = event(1, "2026-06-20");
    const input = {
      ...empty,
      openOccurrences: [
        expense,
        event(2, "2026-06-01", "income"),
        event(3, "2026-06-16", "income"),
      ],
    };
    const pay = { ...options, period: "payperiod" };
    const facts = reportDateFacts(input);
    expect(
      reportNavigation(
        { ...empty, openOccurrences: [expense] },
        pay,
        freeze(facts),
      ),
    ).toMatchObject({
      range: { start: "2026-06-01", end: "2026-06-15" },
      nextRange: { start: "2026-06-16", end: "2026-06-30" },
      canNavigateNext: true,
    });
    expect(reportNavigation(empty, pay, facts)).toMatchObject({
      range: { start: "2026-06-01", end: "2026-06-15" },
      canNavigateNext: false,
    });
    for (const invalid of [
      null,
      { ...facts, extra: true },
      { ...facts, incomeDates: ["2026-02-29"] },
    ])
      expect(() => reportNavigation(empty, pay, invalid)).toThrow();
  });
  it("agrees with displayed unresolved bills for fully paid open occurrences and resolved archives", () => {
    const paid = event(1, "2026-07-01");
    const initial = snapshot();
    initial.openTransactions = [payment(80, { amount: 100 })];
    const projected = projectBudgetOccurrences(initial, {
      from: "2026-01-01",
      until: "2026-01-01",
      locale: "en-US",
    }).openOccurrences[0]!;
    const input = {
      ...empty,
      openOccurrences: [
        { ...projected, dueDate: paid.dueDate, payOnDate: paid.payOnDate },
      ],
    };
    expect(input.openOccurrences[0]!.remainingAmount).toBe(0);
    const nextOptions = {
      range: { start: "2026-07-01", end: "2026-07-31" },
      today: options.baseDate,
      offset: 1,
    };
    expect(
      reportNavigation(input, { ...options, dataType: "unresolved-expenses" })
        .canNavigateNext,
    ).toBe(true);
    expect(upcomingReportExpenses(input, nextOptions).bills).toHaveLength(1);
    const resolved = { ...empty, history: [archived(1, "2026-07-01")] };
    expect(
      reportNavigation(resolved, {
        ...options,
        dataType: "unresolved-expenses",
      }).canNavigateNext,
    ).toBe(false);
    expect(upcomingReportExpenses(resolved, nextOptions).bills).toHaveLength(0);
  });
  it("distinguishes any-future data from the immediately next period and ignores deleted history", () => {
    const input = {
      openOccurrences: [event(1, "2026-08-01")],
      history: [{ ...archived(2, "2026-07-10"), status: "deleted" }],
    };
    expect(reportNavigation(input, options).canNavigateNext).toBe(true);
    expect(
      reportNavigation(input, { ...options, checkFutureData: false })
        .canNavigateNext,
    ).toBe(false);
    expect(
      reportNavigation({ ...empty, history: input.history }, options)
        .canNavigateNext,
    ).toBe(false);
  });
  it.each([
    ["2026-06-30", false],
    ["2026-07-01", true],
    ["2026-07-31", true],
    ["2026-08-01", false],
  ])("uses inclusive next-period membership for %s", (date, expected) => {
    const moved = { ...event(1, date), dueDate: "2020-01-01" };
    expect(
      reportNavigation(
        { ...empty, openOccurrences: [moved] },
        { ...options, checkFutureData: false },
      ).canNavigateNext,
    ).toBe(expected);
  });
  it("retains all, expense and unresolved-expense filters with frozen archive direction", () => {
    const income = {
      ...empty,
      openOccurrences: [event(1, "2026-07-01", "income")],
    };
    const transfer = {
      ...empty,
      openOccurrences: [event(1, "2026-07-01", "transfer")],
    };
    for (const input of [income, transfer]) {
      expect(reportNavigation(input, options).canNavigateNext).toBe(true);
      expect(
        reportNavigation(input, { ...options, dataType: "expenses" })
          .canNavigateNext,
      ).toBe(false);
    }
    const resolved = {
      ...empty,
      history: [
        {
          ...archived(1, "2026-07-01"),
          accountId: null,
          categoryId: null,
          flowId: null,
        },
      ],
    };
    expect(
      reportNavigation(resolved, { ...options, dataType: "expenses" })
        .canNavigateNext,
    ).toBe(true);
    expect(
      reportNavigation(resolved, {
        ...options,
        dataType: "unresolved-expenses",
      }).canNavigateNext,
    ).toBe(false);
    expect(
      reportNavigation(
        { ...empty, history: [archived(1, "2026-07-01", "income")] },
        { ...options, dataType: "expenses" },
      ).canNavigateNext,
    ).toBe(false);
    expect(
      reportNavigation(
        { ...empty, openOccurrences: [event(1, "2026-07-01")] },
        { ...options, dataType: "unresolved-expenses" },
      ).canNavigateNext,
    ).toBe(true);
  });
  it("retains income period boundaries before report filters and stops repeated synthetic periods", () => {
    const input = {
      openOccurrences: [
        event(1, "2026-01-01"),
        event(2, "2026-02-01", "income"),
        event(3, "2026-02-15", "income"),
        event(4, "2026-02-16"),
      ],
      history: [],
    };
    const pay = {
      ...options,
      period: "payperiod",
      baseDate: "2026-02-05",
      offset: -1,
      dataType: "unresolved-expenses",
    };
    expect(reportNavigation(input, pay)).toMatchObject({
      range: { start: "2026-01-01", end: "2026-01-31" },
      canNavigatePrevious: false,
      canNavigateNext: true,
    });
    expect(
      reportNavigation(input, { ...pay, checkFutureData: false })
        .canNavigateNext,
    ).toBe(false);
    expect(reportNavigation(input, { ...pay, offset: -2 })).toMatchObject({
      canNavigatePrevious: false,
      canNavigateNext: false,
    });
    expect(reportNavigation(input, { ...pay, offset: 0 })).toMatchObject({
      range: { start: "2026-02-01", end: "2026-02-14" },
      nextRange: { start: "2026-02-15", end: "2026-02-28" },
      canNavigatePrevious: true,
      canNavigateNext: true,
    });
  });
  it("uses actual first and last data around fallback thirty-day periods", () => {
    const input = {
      ...empty,
      openOccurrences: [event(1, "2026-05-31"), event(2, "2026-07-15")],
    };
    expect(
      reportNavigation(input, { ...options, period: "payperiod" }),
    ).toMatchObject({
      range: { start: "2026-06-15", end: "2026-07-14" },
      canNavigatePrevious: true,
      canNavigateNext: true,
    });
  });
  it.each([
    ["daily", "0001-01-01", "previousRange"],
    ["weekly", "0001-01-07", "previousRange"],
    ["monthly", "0001-01-15", "previousRange"],
    ["yearly", "0001-06-15", "previousRange"],
    ["daily", "9999-12-31", "nextRange"],
    ["weekly", "9999-12-20", "nextRange"],
    ["monthly", "9999-12-15", "nextRange"],
    ["yearly", "9999-06-15", "nextRange"],
  ])(
    "makes unsupported adjacent %s ranges unavailable at %s",
    (period, baseDate, boundary) => {
      expect(
        reportNavigation(empty, { ...options, period, baseDate }),
      ).toHaveProperty(boundary, null);
    },
  );
  it("handles safe-offset exhaustion at the clamped synthetic income period", () => {
    const input = {
      ...empty,
      openOccurrences: [event(1, "2026-06-01", "income")],
    };
    for (const [baseDate, offset] of [
      ["2026-06-01", Number.MIN_SAFE_INTEGER],
      ["2026-05-01", Number.MIN_SAFE_INTEGER + 1],
    ] as const)
      expect(
        reportNavigation(input, {
          ...options,
          period: "payperiod",
          baseDate,
          offset,
        }),
      ).toMatchObject({
        previousRange: null,
        canNavigatePrevious: false,
        canNavigateNext: false,
      });
  });
  it.each([false, true])(
    "refuses a pay period beyond the supported calendar even when future data exists (income anchors: %s)",
    (withIncome) => {
      const input = {
        ...empty,
        openOccurrences: [
          event(1, "9999-12-31"),
          ...(withIncome ? [event(2, "9999-12-01", "income")] : []),
        ],
      };
      expect(
        reportNavigation(input, {
          ...options,
          period: "payperiod",
          baseDate: "9999-12-01",
        }),
      ).toMatchObject({
        range: { start: "9999-12-01", end: "9999-12-30" },
        nextRange: null,
        canNavigateNext: false,
      });
    },
  );
  it("blocks a fallback pay period before the first supported date", () => {
    expect(
      reportNavigation(empty, {
        ...options,
        period: "payperiod",
        baseDate: "0001-01-01",
      }),
    ).toMatchObject({
      range: { start: "0001-01-01", end: "0001-01-30" },
      previousRange: null,
      canNavigatePrevious: false,
    });
  });
  it("rejects malformed projection, options and unsupported current periods instead of hiding them", () => {
    for (const invalid of [
      null,
      { ...options, baseDate: "2026-02-29" },
      { ...options, offset: 0.5 },
      { ...options, dataType: "income" },
      { ...options, extra: true },
      { ...options, baseDate: "9999-12-01", offset: 1 },
    ])
      expect(() => reportNavigation(empty, invalid)).toThrow();
    expect(() => reportNavigation(null, options)).toThrow();
    const duplicate = event(1, "2026-07-01");
    expect(() =>
      reportNavigation(
        { ...empty, openOccurrences: [duplicate, duplicate] },
        options,
      ),
    ).toThrow("duplicate_identity");
  });
  it.each([
    new TypeError("unexpected range failure"),
    new DomainError("missing_reference"),
  ])("propagates unexpected adjacent calculation errors", (failure) => {
    const original = periods.getReportPeriodRange;
    let calls = 0;
    vi.spyOn(periods, "getReportPeriodRange").mockImplementation((input) => {
      if (++calls === 2) throw failure;
      return original(input);
    });
    expect(() => reportNavigation(empty, options)).toThrow(failure);
  });
  it("treats the shared calendar's explicit adjacent date error as an unavailable direction", () => {
    const original = periods.getReportPeriodRange;
    let calls = 0;
    vi.spyOn(periods, "getReportPeriodRange").mockImplementation((input) => {
      if (++calls === 2) throw new DomainError("invalid_date");
      return original(input);
    });
    expect(reportNavigation(empty, options)).toMatchObject({
      previousRange: null,
      canNavigatePrevious: false,
      nextRange: { start: "2026-07-01", end: "2026-07-31" },
    });
  });
});

describe("balance navigation follows the finite forecast", () => {
  const facts = { incomeDates: [], earliestEventDate: null };
  it.each(["daily", "weekly", "payperiod", "monthly", "quarterly", "yearly"])(
    "allows empty %s periods through actual adjacent dates",
    (period) => {
      const input = {
        period,
        baseDate: "2026-06-15",
        offset: 0,
        forecastEnd: "2027-12-31",
      };
      const current = reportBalanceNavigation(freeze(input), freeze(facts));
      expect(current.canNavigatePrevious).toBe(false);
      expect(current.canNavigateNext).toBe(true);
      const next = reportBalanceNavigation({ ...input, offset: 1 }, facts);
      expect(next.range).toEqual(current.nextRange);
      expect(next.canNavigatePrevious).toBe(true);
    },
  );
  it("bounds income-derived pay periods without assuming fourteen days", () => {
    const incomeFacts = {
      incomeDates: ["2026-11-01", "2026-12-01"],
      earliestEventDate: "2026-11-01",
    };
    const result = reportBalanceNavigation(
      {
        period: "payperiod",
        baseDate: "2026-11-09",
        offset: 28,
        forecastEnd: "2027-12-31",
      },
      incomeFacts,
    );
    expect(result.nextRange).toEqual({
      start: "2029-03-20",
      end: "2029-04-18",
    });
    expect(result.canNavigateNext).toBe(false);
    expect(result.canNavigatePrevious).toBe(true);
  });
  it("includes a forecast-end start and stops as soon as the next start is later", () => {
    const input = {
      period: "daily",
      baseDate: "2026-12-30",
      offset: 0,
      forecastEnd: "2026-12-31",
    };
    expect(reportBalanceNavigation(input, facts).canNavigateNext).toBe(true);
    const final = reportBalanceNavigation({ ...input, offset: 1 }, facts);
    expect(final.range).toEqual({ start: "2026-12-31", end: "2026-12-31" });
    expect(final.canNavigateNext).toBe(false);
  });
  it("does not expose a nonexistent adjacent calendar period", () => {
    const result = reportBalanceNavigation(
      {
        period: "yearly",
        baseDate: "9999-12-30",
        offset: 0,
        forecastEnd: "9999-12-31",
      },
      facts,
    );
    expect(result.nextRange).toBeNull();
    expect(result.canNavigateNext).toBe(false);
  });
  it("propagates malformed current options, facts and expired forecast horizons", () => {
    const input = { ...options, forecastEnd: "2027-12-31" };
    for (const invalid of [
      null,
      {},
      { ...input, offset: -1 },
      { ...input, forecastEnd: "2025-12-31" },
      { ...input, forecastEnd: "bad" },
      { ...input, extra: true },
    ])
      expect(() => reportBalanceNavigation(invalid, facts)).toThrow();
    for (const invalid of [null, {}, { ...facts, incomeDates: ["bad"] }])
      expect(() => reportBalanceNavigation(input, invalid)).toThrow();
  });
});
