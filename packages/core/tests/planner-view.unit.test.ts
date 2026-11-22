import { describe, expect, it } from "vitest";
import {
  createPlannerView,
  filterPlannerRows,
  plannerAccountBalance,
  plannerForecastEnd,
  plannerPeriodUnits,
} from "../src/planner-view.js";
import {
  snapshot,
  metadata,
  window,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";
import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import { occurrenceMutationResultSchema } from "../src/occurrence-changes.js";

describe("coherent Planner presentation", () => {
  it("uses explicit pending and committed contexts without changing complete editor data", () => {
    const data = {
      ...snapshot(),
      permission: "owner" as const,
      openTransactions: [payment()],
    };
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: id(90),
        budgetId: data.budgetId,
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        patch: {
          amount: { operation: "set", value: 200 },
          name: { operation: "set", value: "Changed" },
        },
      },
      null,
    );
    const pending = createPlannerView(
      freeze({
        data,
        committed: [],
        pending: [{ command, status: "saving" as const }],
      }),
      window,
      "month",
    );
    expect(pending.occurrences[0]).toMatchObject({
      occurrence: { name: "Changed" },
      id: `${id(2)}:1`,
      calendarAmount: 175,
    });
    expect(pending.occurrences.map((row) => row.balances[0]!.balance)).toEqual([
      825, 725,
    ]);
    expect(pending.rows[0]).toMatchObject({ expense: -300 });
    const receipt = occurrenceMutationResultSchema.parse({
      requestId: command.requestId,
      scopeRevision: 8,
      deleted: [],
      entities: [
        { kind: "flow", entity: { ...data.flows[0]!, version: 2 } },
        {
          kind: "occurrence-change",
          entity: {
            ...metadata,
            id: id(70),
            flowId: id(1),
            scheduleId: id(2),
            position: 1,
            amount: 200,
            name: "Changed",
          },
        },
        {
          kind: "account",
          entity: { ...data.accounts[0]!, balance: 900, version: 2 },
        },
      ],
    });
    const committed = createPlannerView(
      { data, committed: [receipt], pending: [] },
      window,
      "month",
    );
    expect(
      committed.occurrences.map((row) => row.balances[0]!.balance),
    ).toEqual([725, 625]);
    expect(committed.accounts[0]!.balance).toBe(900);
    expect(data.accounts[0]!.balance).toBe(1000);
    expect(data.changes).toEqual([]);
    expect(data.openTransactions[0]!.id).toBe(id(80));
    expect(
      createPlannerView(data, window, "month").occurrences[0]!.balances[0]!
        .balance,
    ).toBe(925);
  });
  it("labels exact weeks and approximate calendar periods without altering their dates", () => {
    for (const [days, unit, count] of [
      [1, "day", 1],
      [2, "day", 2],
      [7, "week", 1],
      [14, "week", 2],
      [28, "month", 1],
      [32, "month", 1],
      [60, "month", 2],
      [90, "quarter", 1],
      [95, "quarter", 1],
      [182, "quarter", 2],
      [362, "year", 1],
      [368, "year", 1],
      [730, "year", 2],
    ] as const)
      expect(plannerPeriodUnits(days)).toEqual({ unit, count });
    for (const days of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => plannerPeriodUnits(days)).toThrow();
    const data = snapshot();
    data.flows[0]!.spansPeriod = true;
    data.flows[0]!.schedules[0]!.kind = "weekly";
    data.flows[0]!.schedules[0]!.intervalEvery = 1;
    data.flows[0]!.schedules[0]!.weekdays = [1, 2, 3, 4, 5, 6, 7];
    data.flows[0]!.schedules[0]!.monthDays = [];
    expect(
      createPlannerView(data, window, "none").occurrences[0]!.badgePeriod,
    ).toBeNull();
  });
  it("forecasts through the selected following calendar year with explicit date-only input", () => {
    expect(plannerForecastEnd("2026-11-07", 1)).toBe("2027-12-31");
    expect(plannerForecastEnd("2024-02-29", 5)).toBe("2029-12-31");
    expect(() => plannerForecastEnd("2026-02-30", 1)).toThrow();
    for (const years of [0, 6, 1.5])
      expect(() => plannerForecastEnd("2026-01-01", years)).toThrow();
  });
  it("keeps committed balances, full forecast totals and current labels through search", () => {
    const data = snapshot();
    data.accounts[0]!.name = "Checking";
    data.categories[0]!.name = "Alimentación";
    data.flows[0]!.name = "Groceries";
    data.flows[0]!.description = "Weekly food";
    data.openTransactions = [payment()];
    const before = structuredClone(data);
    const view = createPlannerView(freeze(data), window, "month");
    expect(data).toEqual(before);
    expect(view.accounts[0]!.balance).toBe(1000);
    expect(view.occurrences.map((row) => row.balances[0]!.balance)).toEqual([
      925, 825,
    ]);
    expect(view.rows[0]).toMatchObject({
      kind: "header",
      income: 0,
      expense: -200,
      difference: -200,
    });
    expect(view.occurrences[0]).toMatchObject({
      id: `${id(2)}:1`,
      accountName: "Checking",
      categoryName: "Alimentación",
      autoPay: false,
      showProgress: true,
      progress: 25,
      periodDays: null,
      calendarAmount: 75,
      calendarStrikeAmount: false,
    });
    expect(filterPlannerRows(view.rows, "  ", "en-US")).toBe(view.rows);
    for (const query of ["groceries", " FOOD ", "checking", "ALIMENTACIÓN"])
      expect(filterPlannerRows(view.rows, query, "es-ES")).toEqual(view.rows);
    const filtered = filterPlannerRows(view.rows, "2026-01-15", "en-US");
    expect(filtered).toEqual([view.rows[0], view.occurrences[1]]);
    expect(plannerAccountBalance(filtered[1]!, id(3))).toBe(825);
    expect(filterPlannerRows(view.rows, "missing", "en-US")).toEqual([]);
  });

  it("omits orphan headings, preserves repeated matches and accepts ungrouped events", () => {
    const view = createPlannerView(
      snapshot(),
      { ...window, until: "2026-03-15" },
      "month",
    );
    const filtered = filterPlannerRows(view.rows, "2026-02", "en-US");
    expect(filtered.map((row) => row.id)).toEqual([
      "header:month:2026-02-01",
      `${id(2)}:3`,
      `${id(2)}:4`,
    ]);
    const plain = createPlannerView(snapshot(), window, "none");
    expect(plain.rows).toEqual(plain.occurrences);
    expect(filterPlannerRows(plain.rows, "current", "en-US")).toEqual(
      plain.rows,
    );
    expect(
      createPlannerView({ ...snapshot(), flows: [] }, window, "week").rows,
    ).toEqual([]);
  });

  it("uses remaining amounts, covered strikethrough and inclusive period lengths", () => {
    const data = snapshot();
    data.flows[0]!.spansPeriod = true;
    data.flows[0]!.autoPay = true;
    data.openTransactions = [payment(80, { amount: 140 })];
    const first = createPlannerView(data, window, "none").occurrences[0]!;
    expect(first).toMatchObject({
      calendarAmount: 100,
      calendarStrikeAmount: true,
      progress: 140,
      periodDays: 14,
      autoPay: true,
    });
    expect(first.balances[0]!.balance).toBe(1000);
    data.flows[0]!.schedules[0]!.amount = 0;
    expect(
      createPlannerView(data, window, "none").occurrences[0],
    ).toMatchObject({ progress: 0, calendarAmount: 0 });
  });

  it("hides archives and shows balances only for the source and transfer destination identities", () => {
    const data = snapshot();
    data.accounts.push({ ...data.accounts[0]!, id: id(6), balance: 500 });
    data.accounts.push({ ...data.accounts[0]!, id: id(7), balance: 800 });
    data.categories[0]!.type = "transfer";
    data.flows[0]!.transferToAccountId = id(6);
    data.history = [history()];
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const view = createPlannerView(data, window, "month");
    expect(view.occurrences).toHaveLength(1);
    const row = view.occurrences[0]!;
    expect(row.id).toBe(`${id(2)}:2`);
    expect(plannerAccountBalance(view.rows[0]!, id(3))).toBeNull();
    expect(plannerAccountBalance(row, id(3))).toBe(900);
    expect(plannerAccountBalance(row, id(6))).toBe(600);
    expect(plannerAccountBalance(row, id(7))).toBeNull();
    expect(plannerAccountBalance({ ...row, balances: [] }, id(3))).toBeNull();
    const expense = createPlannerView(snapshot(), window, "none")
      .occurrences[0]!;
    expect(plannerAccountBalance(expense, id(6))).toBeNull();
  });

  it("presents remaining signed amounts, inclusive moved periods and progress thresholds", () => {
    for (const [direction, amount, tone, textTone] of [
      ["expense", 0, "medium", "medium"],
      ["expense", 25, "success", "medium"],
      ["expense", 100, "warning", "medium"],
      ["expense", 140, "danger", "danger"],
      ["income", 0, "medium", "medium"],
      ["income", 25, "warning", "medium"],
      ["income", 100, "success", "success"],
      ["income", 140, "success", "success"],
    ] as const) {
      const data = snapshot();
      data.categories[0]!.type = direction;
      if (amount) data.openTransactions = [payment(80, { amount })];
      const row = createPlannerView(data, window, "none").occurrences[0]!;
      expect(row).toMatchObject({
        progress: amount,
        progressWidth: Math.min(100, amount),
        progressTone: tone,
        progressTextTone: textTone,
        strikePlannedAmount: amount > 0,
      });
      expect(row.amount).toBe(
        amount >= 100 ? 0 : (direction === "income" ? 1 : -1) * (100 - amount),
      );
    }
    const data = snapshot();
    data.flows[0]!.spansPeriod = true;
    data.changes = [
      {
        ...metadata,
        id: id(82),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        payOnDate: "2026-01-03",
      },
    ];
    const row = createPlannerView(data, window, "none").occurrences[0]!;
    expect(row.moved).toBe(true);
    expect(row.displayDue).toBe("Jan 1\u2009–\u200914, 2026");
    expect(row.displayPayOn).toBe("Jan 3\u2009–\u200916, 2026");
  });

  it("changes only date presentation for explicit styles, including moved periods", () => {
    const data = snapshot();
    const medium = createPlannerView(data, window, "none");
    const long = createPlannerView(data, window, "none", "long");
    expect(long.occurrences[0]).toMatchObject({
      displayDue: "January 1, 2026",
      displayPayOn: "January 1, 2026",
    });
    const financial = (view: typeof medium) =>
      view.occurrences.map((row) => ({
        ...row,
        displayDue: null,
        displayPayOn: null,
      }));
    expect(financial(long)).toEqual(financial(medium));
    expect(filterPlannerRows(long.rows, "Jan 1, 2026", "en-US")).toHaveLength(
      1,
    );
    data.flows[0]!.spansPeriod = true;
    data.changes = [
      {
        ...metadata,
        id: id(82),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        payOnDate: "2026-01-03",
      },
    ];
    const short = createPlannerView(data, window, "none", "short");
    expect(short.occurrences[0]).toMatchObject({
      displayDue: "1/1/26\u2009–\u20091/14/26",
      displayPayOn: "1/3/26\u2009–\u20091/16/26",
    });
    expect(financial(short)).toEqual(
      financial(createPlannerView(data, window, "none")),
    );
  });

  it("rejects invalid snapshots, windows and overflow before presenting financial values", () => {
    const data = snapshot();
    data.accounts[0]!.budgetId = id(21);
    expect(() => createPlannerView(data, window, "none")).toThrow();
    expect(() =>
      createPlannerView(snapshot(), { ...window, from: "2026-02-01" }, "none"),
    ).toThrow();
    const overflow = snapshot();
    overflow.accounts[0]!.balance = -Number.MAX_SAFE_INTEGER;
    expect(() => createPlannerView(overflow, window, "none")).toThrow();
  });
});
