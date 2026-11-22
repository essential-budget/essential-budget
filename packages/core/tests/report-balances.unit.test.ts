import { describe, expect, it, vi } from "vitest";
import {
  prepareReportBalances,
  reportBalancePeriod,
} from "../src/report-balances.js";
import * as planner from "../src/planner.js";
import { calculateOccurrenceAmounts } from "../src/occurrence-amounts.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import { snapshot, payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";
import { addTime } from "../src/dates.js";

const january = { start: "2026-01-01", end: "2026-01-31" };
const template = projectBudgetOccurrences(snapshot(), {
  from: null,
  until: "2026-01-01",
  locale: "en-US",
}).openOccurrences[0]!;
function event(
  position: number,
  date: string,
  amount = 20,
  direction: "income" | "expense" | "transfer" = "expense",
) {
  return {
    ...template,
    position,
    payOnDate: date,
    dueDate: date,
    direction,
    transferToAccountId: direction === "transfer" ? id(4) : null,
    ...calculateOccurrenceAmounts({
      amount,
      direction,
      status: "scheduled",
      transactions: [],
      actualAmount: null,
    }),
  };
}
function source(openOccurrences: ReturnType<typeof event>[] = [], count = 2) {
  const base = snapshot();
  return {
    budgetId: base.budgetId,
    accounts: Array.from({ length: count }, (_, i) => ({
      ...base.accounts[0]!,
      id: id(3 + i),
      name: `Account ${String(i + 1).padStart(2, "0")}`,
      balance: 100,
    })),
    openOccurrences,
  };
}
function period(
  prepared: ReturnType<typeof prepareReportBalances>,
  range = january,
  hiddenAccounts: unknown = [],
) {
  return reportBalancePeriod(prepared, {
    range,
    locale: "en-US",
    hiddenAccounts,
  });
}
const hidden = (accountId = id(3), kind = "account", budgetId = id(20)) => ({
  kind,
  budgetId,
  accountId,
});

describe("complete report balance preparation and period selection", () => {
  it("includes every visible account in starting, ending, points and detail without a five-account cap", () => {
    const result = period(prepareReportBalances(freeze(source([], 16))));
    expect(result.accounts).toHaveLength(16);
    expect(result).toMatchObject({
      startingTotal: 1600,
      endingTotal: 1600,
      netChange: 0,
    });
    expect(
      result.points.map((row) => [row.date, row.total, row.balances.length]),
    ).toEqual([
      [january.start, 1600, 16],
      [january.end, 1600, 16],
    ]);
    expect(
      result.accounts.every(
        (row) =>
          row.startingBalance === 100 &&
          row.endingBalance === 100 &&
          row.events.length === 0,
      ),
    ).toBe(true);
  });
  it("carries the last preceding shared balance through an empty later period", () => {
    const prepared = prepareReportBalances(
      freeze(source([event(1, "2026-01-01")], 1)),
    );
    const result = period(prepared, { start: "2026-01-10", end: "2026-01-19" });
    expect(result).toMatchObject({
      startingTotal: 80,
      endingTotal: 80,
      netChange: 0,
    });
    expect(result.points.map((row) => [row.date, row.total])).toEqual([
      ["2026-01-10", 80],
      ["2026-01-19", 80],
    ]);
    expect(result.accounts[0]!.events).toEqual([]);
  });
  it("carries prior days, groups same-day endings and keeps inclusive endpoint event identity", () => {
    const prepared = prepareReportBalances(
      source(
        [
          event(1, "2025-12-30"),
          event(2, "2026-01-03", 10, "income"),
          event(3, "2026-01-03", 5),
          event(4, "2026-01-31", 15),
          event(5, "2026-02-01", 50),
        ],
        1,
      ),
    );
    const result = period(prepared);
    expect(result).toMatchObject({
      startingTotal: 80,
      endingTotal: 70,
      netChange: -10,
    });
    expect(result.points.map((row) => [row.date, row.total])).toEqual([
      ["2026-01-01", 80],
      ["2026-01-03", 85],
      ["2026-01-31", 70],
    ]);
    expect(
      result.accounts[0]!.events.map((row) => [
        row.occurrence.position,
        row.amount,
      ]),
    ).toEqual([
      [2, 10],
      [3, -5],
      [4, -15],
    ]);
  });
  it("distinguishes before-day summaries from end-of-day points and avoids duplicate single-day boundaries", () => {
    const prepared = prepareReportBalances(
      source([event(1, january.start, 30)], 1),
    );
    const result = period(prepared, {
      start: january.start,
      end: january.start,
    });
    expect(result.points.map((row) => row.total)).toEqual([70]);
    expect(result).toMatchObject({
      startingTotal: 100,
      endingTotal: 70,
      netChange: -30,
    });
    expect(
      period(prepared, { start: "2025-01-01", end: "2025-01-01" }).points.map(
        (row) => row.total,
      ),
    ).toEqual([100]);
  });
  it("keeps transfer impacts under both accounts and applies visibility after shared calculation", () => {
    const prepared = prepareReportBalances(
      source([event(1, january.start, 30, "transfer")]),
    );
    const both = period(prepared);
    expect(both).toMatchObject({
      startingTotal: 200,
      endingTotal: 200,
      netChange: 0,
    });
    expect(
      both.accounts.map((row) => [
        row.endingBalance,
        row.netChange,
        row.events[0]!.amount,
      ]),
    ).toEqual([
      [70, -30, -30],
      [130, 30, 30],
    ]);
    expect(both.accounts[0]!.events[0]!.occurrence).toBe(
      both.accounts[1]!.events[0]!.occurrence,
    );
    expect(period(prepared, january, [hidden(id(3))])).toMatchObject({
      startingTotal: 100,
      endingTotal: 130,
      netChange: 30,
    });
    expect(period(prepared, january, [hidden(id(4))])).toMatchObject({
      startingTotal: 100,
      endingTotal: 70,
      netChange: -30,
    });
    const none = period(prepared, january, [hidden(id(3)), hidden(id(4))]);
    expect(none.accounts).toEqual([]);
    expect(
      none.points.every((row) => row.total === 0 && row.balances.length === 0),
    ).toBe(true);
  });
  it("ignores foreign, unknown and explicitly historical visibility references without reviving them", () => {
    const prepared = prepareReportBalances(source());
    const result = period(prepared, january, [
      hidden(id(3), "account", id(99)),
      hidden(id(3), "historical-account"),
      hidden(id(98)),
    ]);
    expect(result.accounts.map((row) => row.account.id)).toEqual([
      id(3),
      id(4),
    ]);
    expect(result.startingTotal).toBe(200);
  });
  it("uses stable account identity independently of names and explicit locale sorting", () => {
    const input = source();
    input.accounts[0]!.name = "Same";
    input.accounts[1]!.name = "same";
    input.accounts.reverse();
    const result = period(prepareReportBalances(input));
    expect(result.accounts.map((row) => row.account.id)).toEqual([
      id(3),
      id(4),
    ]);
    input.accounts[0]!.name = "Alpha";
    input.accounts[1]!.name = "Zulu";
    expect(
      period(prepareReportBalances(input)).accounts.map(
        (row) => row.account.name,
      ),
    ).toEqual(["Alpha", "Zulu"]);
  });
  it("uses projected balance effects from actual applied/deferred/inert payment projection", () => {
    const data = snapshot();
    data.openTransactions = [
      payment(80, { amount: 25 }),
      payment(81, { amount: 40, balanceState: "deferred" }),
      payment(82, { amount: 90, balanceState: "inert" }),
    ];
    const projection = projectBudgetOccurrences(data, {
      from: null,
      until: january.start,
      locale: "en-US",
    });
    const prepared = prepareReportBalances({
      budgetId: data.budgetId,
      accounts: data.accounts,
      openOccurrences: projection.openOccurrences,
    });
    const result = period(prepared);
    expect(result).toMatchObject({
      startingTotal: 1000,
      endingTotal: 925,
      netChange: -75,
    });
    expect(result.accounts[0]!.events[0]).toMatchObject({
      amount: -75,
      occurrence: {
        effectiveAmount: -100,
        remainingAmount: -35,
        projectedAmount: -75,
      },
    });
  });
  it("retains zero-impact paid open events as inspectable details", () => {
    const input = source([event(1, january.start)], 1);
    input.openOccurrences[0] = {
      ...input.openOccurrences[0]!,
      ...calculateOccurrenceAmounts({
        amount: 20,
        direction: "expense",
        status: "scheduled",
        transactions: [{ id: id(80), amount: 20, balanceState: "applied" }],
        actualAmount: null,
      }),
      transactions: [{ id: id(80), amount: 20, balanceState: "applied" }],
    };
    const result = period(prepareReportBalances(input));
    expect(result).toMatchObject({
      startingTotal: 100,
      endingTotal: 100,
      netChange: 0,
    });
    expect(result.accounts[0]!.events).toHaveLength(1);
    expect(result.accounts[0]!.events[0]!.amount).toBe(0);
  });
  it("copies and freezes preparation, output, event and payment data without recalculating on navigation", () => {
    const spy = vi.spyOn(planner, "calculateFlowRunningTotals");
    try {
      const input = source([event(1, january.start)], 1);
      const prepared = prepareReportBalances(input);
      input.accounts[0]!.balance = 999;
      input.openOccurrences[0]!.name = "Changed afterward";
      const result = period(prepared);
      period(prepared, { start: "2026-02-01", end: "2026-02-28" });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(result.accounts[0]!.startingBalance).toBe(100);
      expect(result.accounts[0]!.events[0]!.occurrence.name).not.toBe(
        "Changed afterward",
      );
      for (const value of [
        prepared,
        prepared.accounts,
        prepared.accounts[0],
        prepared.days,
        prepared.days[0],
        prepared.days[0]!.balances,
        prepared.days[0]!.entries,
        prepared.days[0]!.entries[0]!.occurrence.transactions,
        result,
        result.points,
        result.accounts,
        result.range,
      ])
        expect(Object.isFrozen(value)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
  it("handles no accounts and no events with exact inclusive calendar extremes", () => {
    const prepared = prepareReportBalances(source([], 0));
    const result = period(prepared, { start: "0001-01-01", end: "9999-12-31" });
    expect(result.accounts).toEqual([]);
    expect(result.points.map((row) => [row.date, row.total])).toEqual([
      ["0001-01-01", 0],
      ["9999-12-31", 0],
    ]);
  });
  it("refuses duplicate identities, cross-budget accounts, chronological regressions and missing references", () => {
    const duplicate = source();
    duplicate.accounts.push({ ...duplicate.accounts[0]! });
    expect(() => prepareReportBalances(duplicate)).toThrow(
      "duplicate_identity",
    );
    expect(() =>
      prepareReportBalances(
        source([event(1, january.start), event(1, january.start)]),
      ),
    ).toThrow("duplicate_identity");
    const foreign = source();
    foreign.accounts[0]!.budgetId = id(99);
    expect(() => prepareReportBalances(foreign)).toThrow("invalid_input");
    expect(() =>
      prepareReportBalances(
        source([event(1, "2026-01-02"), event(2, january.start)]),
      ),
    ).toThrow("invalid_input");
    const missing = source([event(1, january.start)]);
    missing.openOccurrences[0]!.accountId = id(99);
    expect(() => prepareReportBalances(missing)).toThrow("missing_reference");
    expect(() =>
      prepareReportBalances(
        source([event(1, january.start, 20, "transfer")], 1),
      ),
    ).toThrow("missing_reference");
  });
  it("rejects malformed preparation, options and ambiguous visibility at strict boundaries", () => {
    for (const value of [
      null,
      {},
      { ...source(), extra: true },
      {
        ...source(),
        openOccurrences: [{ ...event(1, january.start), status: "resolved" }],
      },
    ])
      expect(() => prepareReportBalances(value)).toThrow();
    const prepared = prepareReportBalances(source());
    for (const options of [
      null,
      {},
      { range: { start: "2026-02-01", end: january.start }, locale: "en-US" },
      { range: january, locale: "invalid_locale" },
      {
        range: january,
        locale: "en-US",
        hiddenAccounts: [hidden(), hidden(id(3), "historical-account")],
      },
      { range: january, locale: "en-US", hiddenAccounts: null },
      { range: january, locale: "en-US", actorId: id(1) },
    ])
      expect(() => reportBalancePeriod(prepared, options)).toThrow();
    expect(
      reportBalancePeriod(prepared, { range: january, locale: "es-MX" })
        .startingTotal,
    ).toBe(200);
  });
  it("enforces safe bounds for projected accounts, visible totals and period differences", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const initial = source([event(1, january.start, 1, "income")], 1);
    initial.accounts[0]!.balance = maximum;
    expect(() => prepareReportBalances(initial)).toThrow("amount_overflow");
    const total = source([], 2);
    total.accounts[0]!.balance = maximum;
    const prepared = prepareReportBalances(total);
    expect(() => period(prepared)).toThrow("amount_overflow");
    expect(period(prepared, january, [hidden(id(4))]).startingTotal).toBe(
      maximum,
    );
    const difference = source(
      [event(1, january.start, maximum), event(2, "2026-01-02", maximum)],
      1,
    );
    difference.accounts[0]!.balance = maximum;
    expect(() => period(prepareReportBalances(difference))).toThrow(
      "amount_overflow",
    );
  });
  it("selects later years from one prepared long-range timeline without date or account caps", () => {
    const events = Array.from({ length: 1200 }, (_, index) =>
      event(index + 1, addTime("1950-01-01", index, "month"), 1),
    );
    const prepared = prepareReportBalances(freeze(source(events, 6)));
    expect(prepared.days).toHaveLength(1200);
    const result = period(prepared, { start: "2026-01-01", end: "2026-12-31" });
    expect(result.accounts).toHaveLength(6);
    expect(result.accounts[0]!.events).toHaveLength(12);
    expect(result).toMatchObject({
      startingTotal: -312,
      endingTotal: -324,
      netChange: -12,
    });
    expect(result.points).toHaveLength(13);
  });
});
