import {
  prepareCashflowReport,
  type CashflowReport,
  type ReportViewRow,
} from "@essential-budget/platform";
import { categoryForecast } from "./report-category-fixture.js";

/** Explicit synthetic memberships for the drawing boundary, after financial validation. */
export function cashflowFixture(
  amounts: readonly { income: readonly number[]; expense: readonly number[] }[],
  detail: CashflowReport["detail"] = "events",
): CashflowReport {
  const forecast = categoryForecast();
  const base = prepareCashflowReport(forecast, {
    period: "monthly",
    today: "2026-01-12",
    offset: 0,
  });
  const original = forecast.rows.find((row) => row.kind === "occurrence")!;
  const bins = amounts.map((data, index) => {
    const rows = (direction: "income" | "expense") =>
      data[direction].map((amount, position): ReportViewRow =>
        Object.freeze({
          ...original,
          key: `schedule-${index}-${direction}-${position}:1`,
          amount: direction === "income" ? amount : -amount,
          direction,
          name: "Repeated label",
        }),
      );
    const incomeEvents = rows("income"),
      expenseEvents = rows("expense");
    const income = data.income.reduce((total, amount) => total + amount, 0);
    const expense = data.expense.reduce((total, amount) => total + amount, 0);
    return Object.freeze({
      ...base.bins[0]!,
      key: `period:${index}`,
      income,
      expense,
      net: income - expense,
      events: Object.freeze([...incomeEvents, ...expenseEvents]),
      incomeEvents: Object.freeze(incomeEvents),
      expenseEvents: Object.freeze(expenseEvents),
    });
  });
  const income = bins.reduce((total, bin) => total + bin.income, 0);
  const expense = bins.reduce((total, bin) => total + bin.expense, 0);
  return Object.freeze({
    ...base,
    detail,
    income,
    expense,
    net: income - expense,
    events: Object.freeze(bins.flatMap((bin) => bin.events)),
    incomeEvents: Object.freeze(bins.flatMap((bin) => bin.incomeEvents)),
    expenseEvents: Object.freeze(bins.flatMap((bin) => bin.expenseEvents)),
    bins: Object.freeze(bins),
  });
}
