import { describe, expect, it } from "vitest";
import { prepareUnresolvedReport } from "../src/report-unresolved.js";
import { prepareReportForecast } from "../src/report-forecast.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const options = {
  period: "monthly",
  today: "2026-01-12",
  offset: 0,
  locale: "en-US",
};
function prepared(data = snapshot()) {
  return prepareReportForecast(freeze({ data, committed: [], pending: [] }), {
    until: "2026-03-31",
    locale: "en-US",
    dark: false,
  });
}

describe("unresolved expense report", () => {
  it("retains original immutable labels, urgency, amounts and current-period overdue membership", () => {
    const forecast = prepared();
    const before = JSON.stringify(forecast);
    const report = prepareUnresolvedReport(forecast, freeze(options));
    expect(report.totalAmount).toBe(200);
    expect(report.averageAmount).toBe(100);
    expect(report.largestAmount).toBe(100);
    expect(report.criticalCount).toBe(1);
    expect(
      report.bills.map(({ key, displayName, urgency, daysUntil }) => ({
        key,
        displayName,
        urgency,
        daysUntil,
      })),
    ).toEqual([
      {
        key: `${id(2)}:1`,
        displayName: "Synthetic current",
        urgency: "overdue",
        daysUntil: -11,
      },
      {
        key: `${id(2)}:2`,
        displayName: "Synthetic current (2)",
        urgency: "critical",
        daysUntil: 3,
      },
    ]);
    expect(report.bills[0]!.row).toBe(forecast.rows[0]);
    expect(report.accounts[0]).toMatchObject({
      id: id(3),
      name: "Synthetic current",
      totalAmount: 200,
    });
    expect(report.accounts[0]!.bills[0]).toBe(report.bills[0]);
    expect(report.navigation).toMatchObject({
      range: { start: "2026-01-01", end: "2026-01-31" },
      canNavigatePrevious: false,
      canNavigateNext: true,
    });
    for (const value of [
      report,
      report.bills,
      ...report.bills,
      report.accounts,
      ...report.accounts,
      report.accounts[0]!.bills,
      report.navigation,
      report.navigation.range,
      report.navigation.previousRange,
      report.navigation.nextRange,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    expect(JSON.stringify(forecast)).toBe(before);
    const future = prepareUnresolvedReport(forecast, { ...options, offset: 1 });
    expect(future.bills.map((bill) => bill.row.payOnDate)).toEqual([
      "2026-02-01",
      "2026-02-15",
    ]);
    expect(future.navigation.canNavigatePrevious).toBe(true);
    const daily = prepareUnresolvedReport(forecast, {
      ...options,
      period: "daily",
    });
    expect(daily.bills.map((bill) => bill.key)).toEqual([`${id(2)}:1`]);
  });

  it("uses the same date-range and account filters for bills and future navigation", () => {
    const data = snapshot();
    data.flows[0]!.spansPeriod = true;
    const forecast = prepared(data);
    const filtered = prepareUnresolvedReport(forecast, options);
    expect(filtered.bills).toEqual([]);
    expect(filtered.accounts).toEqual([]);
    expect(filtered.totalAmount).toBe(0);
    expect(filtered.navigation.canNavigateNext).toBe(false);
    expect(
      prepareUnresolvedReport(forecast, {
        ...options,
        showDateRangeExpenses: true,
      }).bills,
    ).toHaveLength(2);
    for (const reference of [
      { kind: "historical-account", budgetId: id(20), accountId: id(3) },
      { kind: "account", budgetId: id(21), accountId: id(3) },
      { kind: "account", budgetId: id(20), accountId: id(99) },
    ]) {
      expect(
        prepareUnresolvedReport(forecast, {
          ...options,
          showDateRangeExpenses: true,
          hiddenAccounts: [reference],
        }).totalAmount,
      ).toBe(200);
    }
    const hidden = prepareUnresolvedReport(forecast, {
      ...options,
      showDateRangeExpenses: true,
      hiddenAccounts: [{ kind: "account", budgetId: id(20), accountId: id(3) }],
    });
    expect(hidden.bills).toEqual([]);
    expect(hidden.navigation.canNavigateNext).toBe(false);
  });

  it("excludes History and nonexpenses but keeps full-budget income period anchors", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    data.history = [{ ...history(), transactionIds: [] }];
    const incomeCategory = {
      ...data.categories[0]!,
      id: id(40),
      type: "income" as const,
    };
    data.categories.push(incomeCategory);
    const schedule = data.flows[0]!.schedules[0]!;
    if (schedule.kind !== "monthly")
      throw new Error("Expected monthly fixture");
    data.flows.push({
      ...data.flows[0]!,
      id: id(41),
      name: "Pay",
      categoryId: id(40),
      schedules: [
        {
          ...schedule,
          id: id(42),
          flowId: id(41),
          monthDays: [5, 20],
          resolvedPositions: [],
        },
      ],
    });
    const forecast = prepared(data);
    const result = prepareUnresolvedReport(forecast, {
      ...options,
      period: "payperiod",
    });
    expect(result.navigation.range).toEqual({
      start: "2026-01-05",
      end: "2026-01-19",
    });
    expect(result.bills.map((bill) => bill.key)).toEqual([`${id(2)}:2`]);
    expect(result.totalAmount).toBe(100);
    expect(result.bills[0]!.row.name).toBe("Synthetic current");
  });

  it("sorts account and event labels with identity ties without merging repeated names", () => {
    const data = snapshot();
    data.accounts.push(
      { ...data.accounts[0]!, id: id(30) },
      { ...data.accounts[0]!, id: id(31), name: "Alpha" },
    );
    for (const [number, accountId, name] of [
      [50, id(3), "Synthetic current"],
      [52, id(30), "Other"],
      [54, id(31), "First"],
    ] as const) {
      data.flows.push({
        ...data.flows[0]!,
        id: id(number),
        accountId,
        name,
        schedules: [
          {
            ...data.flows[0]!.schedules[0]!,
            id: id(number + 1),
            flowId: id(number),
          },
        ],
      });
    }
    const result = prepareUnresolvedReport(prepared(data), options);
    expect(result.accounts.map((account) => account.id)).toEqual([
      id(31),
      id(3),
      id(30),
    ]);
    expect(result.accounts.map((account) => account.totalAmount)).toEqual([
      200, 400, 200,
    ]);
    expect(new Set(result.bills.map((bill) => bill.key)).size).toBe(8);
    expect(result.totalAmount).toBe(800);
    // Labels can themselves contain the duplicate suffix; identities remain distinct.
    const duplicates = structuredClone(data);
    duplicates.flows[1]!.name = "Synthetic current (2)";
    const collision = prepareUnresolvedReport(prepared(duplicates), options);
    expect(
      collision.accounts[1]!.bills.map((bill) => bill.displayName),
    ).toEqual([
      "Synthetic current",
      "Synthetic current (2)",
      "Synthetic current (2)",
      "Synthetic current (2) (2)",
    ]);
  });

  it.each(["0001-01-01", "9999-12-31"])(
    "retains an unavailable adjacent calendar boundary at %s",
    (today) => {
      const forecast = prepared();
      const result = prepareUnresolvedReport(
        {
          ...forecast,
          rows: [],
          dateFacts: { incomeDates: [], earliestEventDate: null },
        },
        { ...options, today, period: "daily" },
      );
      expect(result.bills).toEqual([]);
      expect(
        today === "0001-01-01"
          ? result.navigation.previousRange
          : result.navigation.nextRange,
      ).toBeNull();
    },
  );

  it.each([
    { offset: -1 },
    { today: "2026-02-30" },
    { period: "unknown" },
    { locale: "en_US" },
    { showDateRangeExpenses: "yes" },
    { extra: true },
  ])("rejects invalid options %j", (patch) => {
    expect(() =>
      prepareUnresolvedReport(prepared(), { ...options, ...patch }),
    ).toThrow();
  });
});
