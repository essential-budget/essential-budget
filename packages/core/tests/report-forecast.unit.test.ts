import { describe, expect, it, vi } from "vitest";
import { prepareReportForecast } from "../src/report-forecast.js";
import { reportBalancePeriod } from "../src/report-balances.js";
import { reportNavigation } from "../src/report-navigation.js";
import { upcomingReportExpenses } from "../src/report-data.js";
import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import { resolutionMutationResultSchema } from "../src/resolutions.js";
import * as selectors from "../src/report-occurrences.js";
import * as planner from "../src/planner.js";
import {
  snapshot,
  history,
  metadata,
  payment,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const options = { until: "2026-02-28", locale: "en-US", dark: false };
function view() {
  return { data: snapshot(), committed: [], pending: [] };
}
function projection(value: ReturnType<typeof prepareReportForecast>) {
  return { openOccurrences: value.openOccurrences, history: value.history };
}
function archive(
  number: number,
  date: string,
  direction: "income" | "expense" = "income",
) {
  const original = history();
  return {
    ...original,
    id: id(number),
    scheduleId: id(number + 1),
    flowId: null,
    accountId: null,
    categoryId: null,
    payOnDate: date,
    dueDate: date,
    paidDate: date,
    amount: direction === "income" ? 75 : -75,
    transactionIds: [],
    scheduleSnapshot: { ...original.scheduleSnapshot, id: id(number + 1) },
    categorySnapshot: { ...original.categorySnapshot, type: direction },
  };
}

describe("coherent complete report forecast", () => {
  it("prepares every open occurrence through a finite horizon with shared balances and current labels", () => {
    const input = view();
    const result = prepareReportForecast(freeze(input), options);
    expect(result).toMatchObject({
      budgetId: id(20),
      readRevision: 7,
      latestRevision: 7,
      forecastEnd: options.until,
    });
    expect(result.openOccurrences.map((row) => row.payOnDate)).toEqual([
      "2026-01-01",
      "2026-01-15",
      "2026-02-01",
      "2026-02-15",
    ]);
    expect(result.rows.map((row) => [row.name, row.amount])).toEqual(
      Array.from({ length: 4 }, () => ["Synthetic current", -100]),
    );
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(600);
    expect(result.dateFacts).toEqual({
      incomeDates: [],
      earliestEventDate: "2026-01-01",
    });
    expect(result).not.toHaveProperty("scopeRevision");
    expect(result).not.toHaveProperty("data");
    expect(input.data.accounts[0]!.balance).toBe(1000);
  });

  it("retains old and future archives without extending the open horizon or losing frozen anchors", () => {
    const input = view();
    input.data.history = [
      archive(90, "1900-01-02"),
      archive(100, "9999-12-30"),
      { ...archive(110, "1800-01-01"), status: "deleted", amount: 0 },
    ];
    const result = prepareReportForecast(freeze(input), {
      ...options,
      locale: "es-MX",
      dark: true,
    });
    expect(result.history).toEqual(input.data.history);
    expect(result.dateFacts).toEqual({
      incomeDates: ["1900-01-02", "9999-12-30"],
      earliestEventDate: "1900-01-02",
    });
    expect(result.openOccurrences).toHaveLength(4);
    expect(
      result.rows
        .filter((row) => row.kind === "history")
        .map((row) => [row.payOnDate, row.account.name]),
    ).toEqual([
      ["1800-01-01", "Synthetic original account"],
      ["1900-01-02", "Synthetic original account"],
      ["9999-12-30", "Synthetic original account"],
    ]);
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(600);
  });

  it("includes moved-in future ordinals and keeps moved-out events beyond the open horizon out", () => {
    const input = view();
    input.data.changes = [
      {
        ...metadata,
        id: id(70),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        payOnDate: "2026-03-10",
      },
      {
        ...metadata,
        id: id(71),
        flowId: id(1),
        scheduleId: id(2),
        position: 5,
        payOnDate: "2026-02-14",
        amount: 250,
      },
    ];
    const result = prepareReportForecast(freeze(input), options);
    expect(
      result.openOccurrences.map((row) => [
        row.position,
        row.payOnDate,
        row.effectiveAmount,
      ]),
    ).toEqual([
      [2, "2026-01-15", -100],
      [3, "2026-02-01", -100],
      [5, "2026-02-14", -250],
      [4, "2026-02-15", -100],
    ]);
    expect(result.dateFacts.earliestEventDate).toBe("2026-01-15");
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(450);
  });

  it("keeps offset-zero overdue expenses and full income anchors available before account filtering", () => {
    const input = view();
    input.data.accounts.push({
      ...input.data.accounts[0]!,
      id: id(5),
      name: "Income account",
    });
    input.data.categories.push({
      ...input.data.categories[0]!,
      id: id(6),
      type: "income",
    });
    const incomeSchedule = input.data.flows[0]!.schedules[0]!;
    if (incomeSchedule.kind !== "monthly")
      throw new Error("Expected monthly fixture");
    input.data.flows.push({
      ...input.data.flows[0]!,
      id: id(7),
      accountId: id(5),
      categoryId: id(6),
      schedules: [
        {
          ...incomeSchedule,
          id: id(8),
          flowId: id(7),
          monthDays: [10],
          amount: 500,
        },
      ],
    });
    const result = prepareReportForecast(freeze(input), options);
    expect(result.dateFacts.incomeDates).toEqual(["2026-01-10", "2026-02-10"]);
    const candidate = {
      openOccurrences: result.openOccurrences.filter(
        (row) => row.accountId === id(3),
      ),
      history: [],
    };
    const navigation = reportNavigation(
      candidate,
      {
        period: "payperiod",
        baseDate: "2026-02-12",
        offset: 0,
        dataType: "unresolved-expenses",
        previousMode: "current",
      },
      result.dateFacts,
    );
    expect(navigation.range).toEqual({
      start: "2026-02-10",
      end: "2026-03-12",
    });
    const bills = upcomingReportExpenses(candidate, {
      range: navigation.range,
      today: "2026-02-12",
      offset: 0,
    });
    expect(bills.bills.map((row) => row.payOnDate)).toEqual([
      "2026-01-01",
      "2026-01-15",
      "2026-02-01",
      "2026-02-15",
    ]);
    expect(bills.totalAmount).toBe(400);
    expect(bills.bills.filter((row) => row.urgency === "overdue")).toHaveLength(
      3,
    );
    expect(
      reportBalancePeriod(result.balances, {
        range: navigation.range,
        locale: options.locale,
        hiddenAccounts: [
          { kind: "account", budgetId: id(20), accountId: id(5) },
        ],
      }).endingTotal,
    ).toBe(600);
    expect(result.dateFacts.incomeDates).toEqual(["2026-01-10", "2026-02-10"]);
  });

  it("reuses preparation across period navigation without projecting or recalculating again", () => {
    const select = vi.spyOn(selectors, "projectReportOccurrences");
    const calculate = vi.spyOn(planner, "calculateFlowRunningTotals");
    try {
      const result = prepareReportForecast(view(), options);
      for (const offset of [0, 1, -1, 0]) {
        const navigation = reportNavigation(
          projection(result),
          { period: "monthly", baseDate: "2026-02-12", offset },
          result.dateFacts,
        );
        reportBalancePeriod(result.balances, {
          range: navigation.range,
          locale: options.locale,
        });
      }
      expect(select).toHaveBeenCalledTimes(1);
      expect(calculate).toHaveBeenCalledTimes(1);
    } finally {
      select.mockRestore();
      calculate.mockRestore();
    }
  });

  it("uses committed accounts, frozen closures and payments without double-projecting historical amounts", () => {
    const input = view();
    input.data.permission = "owner";
    input.data.openTransactions = [
      payment(80, { position: 2 }),
      payment(81, { position: 2, amount: 40, balanceState: "deferred" }),
      payment(82, { position: 2, amount: 90, balanceState: "inert" }),
    ];
    const closed = history();
    const receipt = resolutionMutationResultSchema.parse({
      requestId: id(92),
      scopeRevision: 8,
      entities: [
        {
          kind: "flow",
          entity: {
            ...input.data.flows[0]!,
            version: 2,
            schedules: [
              {
                ...input.data.flows[0]!.schedules[0]!,
                version: 2,
                resolvedPositions: [1],
              },
            ],
          },
        },
        { kind: "history", entity: closed },
        {
          kind: "transaction",
          entity: {
            ...payment(70, { amount: 75 }),
            historyId: closed.id,
            version: 2,
          },
        },
        {
          kind: "account",
          entity: {
            ...input.data.accounts[0]!,
            version: 2,
            balance: 925,
            name: "Committed balance",
          },
        },
      ],
      deleted: [],
    });
    const result = prepareReportForecast(
      freeze({ ...input, committed: [receipt] }),
      options,
    );
    expect(result).toMatchObject({ readRevision: 7, latestRevision: 8 });
    expect(result.openOccurrences.map((row) => row.position)).toEqual([
      2, 3, 4,
    ]);
    expect(result.openOccurrences[0]).toMatchObject({
      effectiveAmount: -100,
      remainingAmount: -35,
      projectedAmount: -75,
    });
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(650);
    expect(result.rows.find((row) => row.kind === "history")).toMatchObject({
      name: closed.name,
      amount: -75,
      account: closed.accountSnapshot,
    });
    expect(
      result.rows.find((row) => row.kind === "occurrence")!.account.name,
    ).toBe("Committed balance");
  });

  it("uses only current permitted drafts without rebasing stale flow versions", () => {
    const input = view();
    input.data.permission = "owner";
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: id(92),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 5,
        expectedFlowVersion: 1,
        expectedVersion: null,
        patch: {
          payOnDate: { operation: "set", value: "2026-01-05" },
          name: { operation: "set", value: "Pending income" },
          categoryId: { operation: "set", value: id(6) },
          amount: { operation: "set", value: 300 },
        },
      },
      null,
    );
    input.data.categories.push({
      ...input.data.categories[0]!,
      id: id(6),
      type: "income",
    });
    const pending = [{ command, status: "uncertain" as const }];
    const result = prepareReportForecast(
      freeze({ ...input, pending }),
      options,
    );
    expect(result.dateFacts.incomeDates).toEqual(["2026-01-05"]);
    expect(result.rows.find((row) => row.key === `${id(2)}:5`)).toMatchObject({
      name: "Pending income",
      amount: 300,
    });
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(900);
    const stale = prepareReportForecast(
      {
        ...input,
        data: {
          ...input.data,
          flows: [{ ...input.data.flows[0]!, version: 2 }],
        },
        pending,
      },
      options,
    );
    expect(stale.openOccurrences).toHaveLength(4);
    expect(stale.dateFacts.incomeDates).toEqual([]);
    const denied = prepareReportForecast(
      { ...input, data: { ...input.data, permission: "view" }, pending },
      options,
    );
    expect(denied.openOccurrences).toHaveLength(4);
    expect(input.data.changes).toEqual([]);
  });

  it("copies and deeply freezes exposed forecasts and date facts without a storage owner", () => {
    const input = view();
    input.data.history = [archive(90, "1900-01-02")];
    const result = prepareReportForecast(input, options);
    input.data.accounts[0]!.name = "Later mutation";
    input.data.history[0]!.accountSnapshot.name = "Later archive mutation";
    expect(result.accounts[0]!.name).toBe("Synthetic current");
    expect(result.history[0]!.accountSnapshot.name).toBe(
      "Synthetic original account",
    );
    for (const value of [
      result,
      result.dateFacts,
      result.dateFacts.incomeDates,
      result.openOccurrences,
      result.openOccurrences[0],
      result.history,
      result.history[0],
      result.history[0]!.accountSnapshot,
      result.rows,
      result.rows.find((row) => row.kind === "occurrence")!.occurrence,
      result.rows.find((row) => row.kind === "occurrence")!.occurrence
        .transactions,
      result.balances,
    ])
      expect(Object.isFrozen(value)).toBe(true);
  });

  it("handles empty budgets and retained schedules without an arbitrary retention window", () => {
    const empty = view();
    empty.data.flows = [];
    empty.data.accounts = [];
    empty.data.categories = [];
    expect(prepareReportForecast(freeze(empty), options)).toMatchObject({
      rows: [],
      openOccurrences: [],
      history: [],
      dateFacts: { incomeDates: [], earliestEventDate: null },
      balances: { accounts: [], days: [] },
    });
    const old = view();
    old.data.flows[0]!.schedules[0]!.startDate = "1950-01-01";
    old.data.flows[0]!.schedules[0]!.monthDays = [1];
    const result = prepareReportForecast(freeze(old), options);
    expect(result.openOccurrences).toHaveLength(914);
    expect(result.dateFacts.earliestEventDate).toBe("1950-01-01");
    expect(result.balances.days.at(-1)!.balances[0]!.balance).toBe(-90400);
  });

  it("rejects invalid options, incomplete identities, broken references and existing operational overflow", () => {
    for (const invalid of [
      null,
      {},
      { ...options, until: "2026-02-30" },
      { ...options, locale: "invalid_locale" },
      { ...options, dark: 0 },
      { ...options, hiddenAccounts: [] },
    ])
      expect(() => prepareReportForecast(view(), invalid)).toThrow();
    const duplicate = view();
    duplicate.data.accounts.push({ ...duplicate.data.accounts[0]! });
    expect(() => prepareReportForecast(duplicate, options)).toThrow();
    const missing = view();
    missing.data.flows[0]!.accountId = id(999);
    expect(() => prepareReportForecast(missing, options)).toThrow(
      "missing_reference",
    );
    const excessive = view();
    excessive.data.flows[0]!.schedules[0]!.startDate = "0001-01-01";
    excessive.data.flows[0]!.schedules[0]!.monthDays = Array.from(
      { length: 32 },
      (_, i) => i + 1,
    );
    expect(() => prepareReportForecast(excessive, options)).toThrow(
      "invalid_schedule",
    );
  });
});
