import { describe, expect, it } from "vitest";
import { prepareCashflowReport } from "../src/report-cashflow.js";
import { prepareReportForecast } from "../src/report-forecast.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const options = { period: "monthly", today: "2026-01-12", offset: 0 };
const hidden = (accountId: string) => ({
  kind: "account",
  budgetId: id(20),
  accountId,
});
function archived(number: number, amount: number) {
  const row = history();
  return {
    ...row,
    id: id(number),
    flowId: null,
    categoryId: null,
    accountId: null,
    scheduleId: id(number + 1),
    payOnDate: "2026-01-03",
    amount,
    scheduleSnapshot: { ...row.scheduleSnapshot, id: id(number + 1) },
    transactionIds: [],
  };
}
function mixed() {
  const data = snapshot();
  const flow = data.flows[0]!;
  const schedule = flow.schedules[0]!;
  if (schedule.kind !== "monthly") throw new Error("Expected monthly fixture");
  data.accounts.push({ ...data.accounts[0]!, id: id(12), name: "Savings" });
  data.categories.push(
    { ...data.categories[0]!, id: id(11), name: "Salary", type: "income" },
    { ...data.categories[0]!, id: id(15), name: "Transfers", type: "transfer" },
  );
  data.flows.push(
    {
      ...flow,
      id: id(10),
      name: "Synthetic income",
      accountId: id(12),
      categoryId: id(11),
      schedules: [
        {
          ...schedule,
          id: id(13),
          flowId: id(10),
          amount: 1000,
          monthDays: [5, 20],
        },
      ],
    },
    {
      ...flow,
      id: id(14),
      name: "Synthetic transfer",
      categoryId: id(15),
      transferToAccountId: id(12),
      schedules: [
        {
          ...schedule,
          id: id(16),
          flowId: id(14),
          amount: 200,
          monthDays: [10],
        },
      ],
    },
  );
  schedule.resolvedPositions = [1];
  data.history.push(
    { ...history(), payOnDate: "2026-01-03" },
    {
      ...archived(91, 0),
      status: "deleted",
      payOnDate: "2026-01-06",
      categorySnapshot: { ...history().categorySnapshot, type: "income" },
    },
  );
  return data;
}
function prepared(data = mixed()) {
  return prepareReportForecast(freeze({ data, committed: [], pending: [] }), {
    until: "2026-03-31",
    locale: "en-US",
    dark: false,
  });
}
function archiveOnly(amounts: readonly number[]) {
  const data = snapshot();
  data.flows = [];
  data.accounts = [];
  data.categories = [];
  data.history = amounts.map((amount, index) =>
    archived(100 + index * 2, amount),
  );
  return prepared(data);
}

describe("coherent cashflow report", () => {
  it("reuses integer period totals and original frozen income/expense rows across inclusive bins", () => {
    const forecast = prepared();
    const before = JSON.stringify(forecast);
    const result = prepareCashflowReport(forecast, freeze(options));
    expect(result).toMatchObject({
      income: 2000,
      expense: 175,
      net: 1825,
      detail: "events",
    });
    expect(
      result.bins.map((bin) => [
        bin.start,
        bin.end,
        bin.income,
        bin.expense,
        bin.net,
      ]),
    ).toEqual([
      ["2026-01-01", "2026-01-07", 1000, 75, 925],
      ["2026-01-08", "2026-01-14", 0, 0, 0],
      ["2026-01-15", "2026-01-21", 1000, 100, 900],
      ["2026-01-22", "2026-01-28", 0, 0, 0],
      ["2026-01-29", "2026-01-31", 0, 0, 0],
    ]);
    expect(result.events).toHaveLength(4);
    expect(result.incomeEvents).toHaveLength(2);
    expect(result.expenseEvents).toHaveLength(2);
    expect(result.events.every((row) => forecast.rows.includes(row))).toBe(
      true,
    );
    expect(result.bins.flatMap((bin) => bin.events)).toEqual(result.events);
    expect(result.bins[0]!.expenseEvents[0]).toBe(result.expenseEvents[0]);
    expect(result.expenseEvents[0]).toMatchObject({
      kind: "history",
      name: "Synthetic frozen",
      amount: -75,
      account: { name: "Synthetic original account" },
    });
    for (const object of [
      result,
      result.events,
      result.incomeEvents,
      result.expenseEvents,
      result.bins,
      result.navigation,
      result.navigation.range,
      result.navigation.previousRange,
      result.navigation.nextRange,
      ...result.bins.flatMap((bin) => [
        bin,
        bin.events,
        bin.incomeEvents,
        bin.expenseEvents,
      ]),
    ])
      expect(Object.isFrozen(object)).toBe(true);
    expect(JSON.stringify(forecast)).toBe(before);
  });

  it("filters current-budget live accounts consistently across totals, bins and original membership", () => {
    const forecast = prepared();
    const result = prepareCashflowReport(forecast, {
      ...options,
      hiddenAccounts: [hidden(id(12))],
    });
    expect(result).toMatchObject({ income: 0, expense: 175, net: -175 });
    expect(result.incomeEvents).toEqual([]);
    expect(result.events).toEqual(result.expenseEvents);
    expect(result.bins.map((bin) => bin.net)).toEqual([-75, 0, -100, 0, 0]);
    const allHidden = prepareCashflowReport(forecast, {
      ...options,
      hiddenAccounts: [hidden(id(12)), hidden(id(3))],
    });
    expect(allHidden).toMatchObject({
      income: 0,
      expense: 0,
      net: 0,
      events: [],
    });
    expect(allHidden.navigation).toEqual(result.navigation);
    expect(allHidden.navigation.canNavigateNext).toBe(true);
    expect(allHidden.bins).toHaveLength(5);
    for (const reference of [
      { ...hidden(id(12)), budgetId: id(21) },
      { ...hidden(id(12)), kind: "historical-account" },
      hidden(id(99)),
    ])
      expect(
        prepareCashflowReport(forecast, {
          ...options,
          hiddenAccounts: [reference],
        }).net,
      ).toBe(1825);
  });

  it("retains orphaned archived labels even when a matching snapshot identity is hidden", () => {
    const data = mixed();
    data.history[0]!.accountId = null;
    data.history[0]!.categoryId = null;
    data.history[0]!.flowId = null;
    const result = prepareCashflowReport(prepared(data), {
      ...options,
      hiddenAccounts: [hidden(id(3))],
    });
    expect(result).toMatchObject({ income: 2000, expense: 75, net: 1925 });
    expect(result.expenseEvents).toHaveLength(1);
    expect(result.expenseEvents[0]).toMatchObject({
      kind: "history",
      history: { accountId: null },
      account: { id: id(3), name: "Synthetic original account" },
    });
  });

  it("keeps complete income anchors and neutral/deleted date bins without counting them as financial members", () => {
    const result = prepareCashflowReport(prepared(), {
      ...options,
      period: "payperiod",
      hiddenAccounts: [hidden(id(12))],
    });
    expect(result.navigation.range).toEqual({
      start: "2026-01-05",
      end: "2026-01-19",
    });
    expect(result).toMatchObject({ income: 0, expense: 100, net: -100 });
    expect(
      result.bins.map((bin) => [bin.start, bin.end, bin.events.length]),
    ).toEqual([
      ["2026-01-06", "2026-01-06", 0],
      ["2026-01-10", "2026-01-10", 0],
      ["2026-01-15", "2026-01-15", 1],
    ]);
    expect(result.bins.every((bin) => bin.weekNumber === null)).toBe(true);
  });

  it("navigates retained history and future data independently of visibility without including overdue rows", () => {
    const data = mixed();
    data.history[0]!.payOnDate = "2025-12-31";
    const forecast = prepared(data);
    const current = prepareCashflowReport(forecast, options);
    expect(current.expense).toBe(100);
    expect(current.navigation.canNavigatePrevious).toBe(true);
    const previous = prepareCashflowReport(forecast, {
      ...options,
      offset: -1,
    });
    expect(previous).toMatchObject({ income: 0, expense: 75, net: -75 });
    expect(previous.events[0]!.payOnDate).toBe("2025-12-31");
    const next = prepareCashflowReport(forecast, { ...options, offset: 1 });
    expect(next).toMatchObject({ income: 2000, expense: 200, net: 1800 });
    expect(
      next.events.every((row) => row.payOnDate.startsWith("2026-02")),
    ).toBe(true);
  });

  it.each(["quarterly", "yearly"] as const)(
    "marks %s periods as aggregate while preserving all member identities",
    (period) => {
      const result = prepareCashflowReport(prepared(), { ...options, period });
      expect(result).toMatchObject({
        detail: "aggregate",
        income: 6000,
        expense: 575,
        net: 5425,
      });
      expect(result.bins).toHaveLength(period === "yearly" ? 12 : 13);
      expect(result.incomeEvents).toHaveLength(6);
      expect(result.expenseEvents).toHaveLength(6);
      expect(new Set(result.bins.map((bin) => bin.key)).size).toBe(
        result.bins.length,
      );
    },
  );

  it("keeps empty calendar slots, zero totals and an empty pay-period dataset honest", () => {
    const forecast = prepared();
    for (const [period, length] of [
      ["daily", 1],
      ["weekly", 7],
      ["monthly", 5],
    ] as const) {
      const result = prepareCashflowReport(forecast, {
        period,
        today: "2026-04-12",
        offset: 0,
      });
      expect(result).toMatchObject({
        income: 0,
        expense: 0,
        net: 0,
        events: [],
        detail: "events",
      });
      expect(result.bins).toHaveLength(length);
      expect(
        result.bins.every((bin) => bin.events.length === 0 && bin.net === 0),
      ).toBe(true);
    }
    const empty = prepareCashflowReport(archiveOnly([]), {
      ...options,
      period: "payperiod",
    });
    expect(empty.bins).toEqual([]);
    expect(empty.navigation.canNavigateNext).toBe(false);
    expect(empty.navigation.canNavigatePrevious).toBe(false);
  });

  it("retains zero-valued financial events for inspection", () => {
    const data = mixed();
    for (const flow of data.flows)
      for (const schedule of flow.schedules) schedule.amount = 0;
    data.history[0]!.amount = 0;
    const result = prepareCashflowReport(prepared(data), options);
    expect(result).toMatchObject({ income: 0, expense: 0, net: 0 });
    expect(result.events).toHaveLength(4);
    expect(result.bins.flatMap((bin) => bin.events)).toEqual(result.events);
  });

  it("retains numbered weekly bins for dense pay periods", () => {
    const data = snapshot();
    const schedule = data.flows[0]!.schedules[0]!;
    if (schedule.kind !== "monthly")
      throw new Error("Expected monthly fixture");
    schedule.monthDays = Array.from({ length: 16 }, (_, index) => index + 1);
    const result = prepareCashflowReport(prepared(data), {
      ...options,
      period: "payperiod",
      today: "2026-01-01",
    });
    expect(result.navigation.range).toEqual({
      start: "2026-01-01",
      end: "2026-01-30",
    });
    expect(
      result.bins.map((bin) => [
        bin.weekNumber,
        bin.start,
        bin.end,
        bin.expense,
      ]),
    ).toEqual([
      [1, "2026-01-01", "2026-01-07", 700],
      [2, "2026-01-08", "2026-01-14", 700],
      [3, "2026-01-15", "2026-01-21", 200],
    ]);
    expect(result.expenseEvents).toHaveLength(16);
    expect(result.net).toBe(-1600);
  });

  it("keeps equal flow positions from different schedules distinct even when their names match", () => {
    const data = mixed();
    const original = data.flows[0]!.schedules[0]!;
    data.flows[0]!.schedules.push({
      ...original,
      id: id(30),
      resolvedPositions: [],
    });
    const result = prepareCashflowReport(prepared(data), options);
    expect(result.events).toHaveLength(6);
    expect(new Set(result.events.map((row) => row.key)).size).toBe(6);
    const fifteenth = result.expenseEvents.filter(
      (row) => row.payOnDate === "2026-01-15",
    );
    expect(fifteenth.map((row) => row.key)).toEqual([
      `${id(2)}:2`,
      `${id(30)}:2`,
    ]);
    expect(fifteenth[0]!.name).toBe(fifteenth[1]!.name);
  });

  it("retains safe integer extremes and rejects aggregate overflow through the shared calculator", () => {
    const result = prepareCashflowReport(
      archiveOnly([-Number.MAX_SAFE_INTEGER]),
      options,
    );
    expect(result.expense).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.net).toBe(-Number.MAX_SAFE_INTEGER);
    expect(() =>
      prepareCashflowReport(
        archiveOnly([-Number.MAX_SAFE_INTEGER, -1]),
        options,
      ),
    ).toThrow("amount_overflow");
  });

  it("preserves unavailable calendar adjacency at both supported date boundaries", () => {
    const forecast = archiveOnly([]);
    expect(
      prepareCashflowReport(forecast, {
        ...options,
        period: "daily",
        today: "0001-01-01",
      }).navigation.previousRange,
    ).toBeNull();
    expect(
      prepareCashflowReport(forecast, {
        ...options,
        period: "daily",
        today: "9999-12-31",
      }).navigation.nextRange,
    ).toBeNull();
  });

  it("groups signed account/category totals while sorting income first and named flows independently of amount", () => {
    const data = mixed();
    data.history = [];
    data.flows[0]!.name = "Zulu expense";
    data.flows[0]!.schedules[0]!.resolvedPositions = [];
    data.flows[1]!.accountId = id(3);
    data.categories[0]!.name = "Alpha expense";
    data.categories[1]!.name = "Zulu income";
    data.categories.push(
      { ...data.categories[1]!, id: id(50), name: "Álgebra income" },
      {
        ...data.categories[0]!,
        id: id(51),
        name: "Child expense",
        parentId: id(4),
      },
    );
    const copy = (
      number: number,
      categoryId: string,
      name: string,
      amount: number,
    ) => ({
      ...data.flows[0]!,
      id: id(number),
      categoryId,
      name,
      schedules: data.flows[0]!.schedules.map((schedule) => ({
        ...schedule,
        id: id(number + 1),
        flowId: id(number),
        amount,
      })),
    });
    data.flows.push(
      copy(40, id(4), "Alpha expense", 400),
      copy(42, id(4), "Alpha expense", 50),
      copy(44, id(50), "Other income", 100),
      copy(46, id(51), "Child flow", 25),
    );
    const forecast = prepared(data);
    const result = prepareCashflowReport(forecast, {
      ...options,
      locale: "es-ES",
    });
    expect(result.nodes).toHaveLength(1);
    const account = result.nodes[0]!;
    expect(account.amount).toBe(1050);
    expect(
      account.children.map((node) => [node.name, node.kind, node.amount]),
    ).toEqual([
      ["Álgebra income", "category", 200],
      ["Zulu income", "category", 2000],
      ["Alpha expense", "category", -1100],
      ["Child expense", "category", -50],
    ]);
    const expense = account.children[2]!;
    expect(expense.children.map((node) => [node.name, node.amount])).toEqual([
      ["Alpha expense", 800],
      ["Alpha expense", 100],
      ["Zulu expense", 200],
    ]);
    expect(new Set(expense.children.map((node) => node.key)).size).toBe(3);
    expect(
      expense.children[0]!.children.map((node) => node.events[0]!.payOnDate),
    ).toEqual(["2026-01-01", "2026-01-15"]);
    expect(account.events.every((row) => result.events.includes(row))).toBe(
      true,
    );
    expect(Object.isFrozen(account.children)).toBe(true);
    expect(Object.isFrozen(expense.children[0]!.events)).toBe(true);
    expect(account.amount).toBe(result.net);
  });

  it("keeps recorded category directions distinct after the live category changes type", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const archivedRow = history();
    data.history = [
      {
        ...archivedRow,
        amount: 75,
        payOnDate: "2026-01-01",
        accountSnapshot: {
          ...archivedRow.accountSnapshot,
          name: data.accounts[0]!.name,
        },
        categorySnapshot: {
          ...archivedRow.categorySnapshot,
          name: data.categories[0]!.name,
          type: "income",
        },
      },
    ];
    const result = prepareCashflowReport(prepared(data), options);
    expect(result.net).toBe(-25);
    const account = result.nodes[0]!;
    expect(account.amount).toBe(-25);
    expect(
      account.children.map((node) => [node.id, node.name, node.amount]),
    ).toEqual([
      [id(4), data.categories[0]!.name, 75],
      [id(4), data.categories[0]!.name, -100],
    ]);
    expect(account.children[0]!.key).not.toBe(account.children[1]!.key);
    expect(account.children[0]!.events[0]!.kind).toBe("history");
    expect(account.children[0]!.children[0]!.children[0]!.liveId).toBeNull();
  });

  it("uses exact signed totals for balanced maximum-size income and expense groups without a combined magnitude overflow", () => {
    const data = snapshot();
    data.flows = [];
    data.accounts = [];
    data.categories = [];
    const expense = archived(100, -Number.MAX_SAFE_INTEGER);
    data.history = [
      expense,
      {
        ...archived(102, Number.MAX_SAFE_INTEGER),
        categorySnapshot: { ...expense.categorySnapshot, type: "income" },
      },
    ];
    const result = prepareCashflowReport(prepared(data), options);
    expect(result.net).toBe(0);
    expect(result.income).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.expense).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]!.amount).toBe(0);
    expect(result.nodes[0]!.liveId).toBeNull();
    expect(result.nodes[0]!.children.map((node) => node.amount)).toEqual([
      Number.MAX_SAFE_INTEGER,
      -Number.MAX_SAFE_INTEGER,
    ]);
  });

  it.each([
    { ...options, period: "annual" },
    { ...options, today: "2026-02-30" },
    { ...options, offset: 0.5 },
    { ...options, locale: "not_a_locale" },
    { ...options, hiddenAccounts: [id(3)] },
    { ...options, hiddenAccounts: [{ ...hidden(id(3)), budgetId: "invalid" }] },
    { ...options, unknown: true },
  ])("rejects malformed options %j", (input) => {
    expect(() => prepareCashflowReport(prepared(), input)).toThrow();
  });
});
