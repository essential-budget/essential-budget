import type { BudgetOccurrences } from "./budget-occurrences.js";
import { presentBudgetOccurrences } from "./occurrence-presentation.js";
import type { OccurrenceView } from "./occurrence-state.js";
import { z } from "zod";
import {
  addTime,
  formatDateForSearch,
  formatDate,
  formatCompactDateRange,
  getDateRange,
  getDaysDifference,
} from "./dates.js";
import { type FlowCalculation, type Occurrence } from "./occurrences.js";
import {
  addFlowPlannerHeaders,
  calculateFlowRunningTotals,
  type PlannerGrouping,
} from "./planner.js";

export function plannerForecastEnd(today: string, years: number): string {
  z.number().int().min(1).max(5).parse(years);
  return getDateRange(addTime(today, years, "year"), "year").end;
}

/** Retained approximate display units; financial ranges still use exact dates. */
export function plannerPeriodUnits(days: number) {
  z.number().int().positive().safe().parse(days);
  const years = Math.round(days / 365);
  if (years >= 1 && Math.abs(days - years * 365) <= 3)
    return { unit: "year" as const, count: years };
  const quarters = Math.round(days / 91);
  if (quarters >= 1 && Math.abs(days - quarters * 91) <= 4)
    return { unit: "quarter" as const, count: quarters };
  const months = Math.round(days / 30);
  if (months >= 1 && Math.abs(days - months * 30) <= 2)
    return { unit: "month" as const, count: months };
  if (days % 7 === 0) return { unit: "week" as const, count: days / 7 };
  return { unit: "day" as const, count: days };
}

export function plannerOccurrenceId(
  occurrence: Pick<Occurrence, "scheduleId" | "position">,
): string {
  return `${occurrence.scheduleId}:${occurrence.position}`;
}

/** Balances and headers are calculated from the complete forecast before search. */
export function createPlannerView(
  input: BudgetOccurrences | OccurrenceView,
  window: Pick<FlowCalculation, "from" | "until" | "locale">,
  grouping: PlannerGrouping,
) {
  const data = presentBudgetOccurrences(
    "data" in input ? input : { data: input, committed: [], pending: [] },
    window,
  );
  const { openOccurrences } = data;
  const accounts = data.accounts.map(({ id, name, balance }) => ({
    id,
    name,
    balance,
  }));
  const accountMap = new Map(data.accounts.map((row) => [row.id, row]));
  const categoryMap = new Map(data.categories.map((row) => [row.id, row]));
  const flowMap = new Map(data.flows.map((row) => [row.id, row]));
  const occurrences = calculateFlowRunningTotals(openOccurrences, accounts).map(
    ({ balances, ...occurrence }) => {
      // The strict snapshot and projection establish every same-budget reference.
      const flow = flowMap.get(occurrence.flowId)!;
      const category = categoryMap.get(occurrence.categoryId)!;
      const account = accountMap.get(occurrence.accountId)!;
      const covered =
        occurrence.transactionTotal > 0 && occurrence.remainingAmount === 0;
      const progress =
        occurrence.plannedAmount === 0
          ? 0
          : (occurrence.transactionTotal / Math.abs(occurrence.plannedAmount)) *
            100;
      const progressTone =
        occurrence.direction === "income"
          ? progress >= 100
            ? "success"
            : progress >= 1
              ? "warning"
              : "medium"
          : progress > 100
            ? "danger"
            : progress === 100
              ? "warning"
              : progress >= 1
                ? "success"
                : "medium";
      const progressTextTone =
        occurrence.direction === "income"
          ? progress >= 100
            ? "success"
            : "medium"
          : progress > 100
            ? "danger"
            : "medium";
      const periodDays = occurrence.period
        ? getDaysDifference(occurrence.period.end, occurrence.period.start) + 1
        : null;
      const displayDue = occurrence.period
        ? formatCompactDateRange(occurrence.period, window.locale)
        : formatDate(occurrence.dueDate, window.locale);
      const displayPayOn = occurrence.period
        ? formatCompactDateRange(
            {
              start: occurrence.payOnDate,
              end: addTime(
                occurrence.payOnDate,
                getDaysDifference(
                  occurrence.period.end,
                  occurrence.period.start,
                ),
                "day",
              ),
            },
            window.locale,
          )
        : formatDate(occurrence.payOnDate, window.locale);
      return {
        kind: "occurrence" as const,
        id: plannerOccurrenceId(occurrence),
        occurrence,
        balances,
        accountName: account.name,
        categoryName: category.name,
        iconName: category.iconName,
        autoPay: flow.autoPay,
        showProgress: flow.showProgress,
        progress,
        progressTone,
        progressTextTone,
        progressWidth: Math.min(100, progress),
        amount:
          occurrence.transactionTotal > 0
            ? occurrence.remainingAmount
            : occurrence.effectiveAmount,
        strikePlannedAmount: occurrence.transactionTotal > 0,
        displayDue,
        displayPayOn,
        moved: occurrence.dueDate !== occurrence.payOnDate,
        periodDays,
        badgePeriod:
          periodDays !== null && periodDays > 1
            ? plannerPeriodUnits(periodDays)
            : null,
        calendarAmount: Math.abs(
          covered ? occurrence.plannedAmount : occurrence.remainingAmount,
        ),
        calendarStrikeAmount: covered,
      };
    },
  );
  const byId = new Map(occurrences.map((row) => [row.id, row]));
  const rows = addFlowPlannerHeaders(openOccurrences, grouping).map((row) =>
    row.kind === "header"
      ? { ...row, id: `header:${row.grouping}:${row.start}` }
      : byId.get(plannerOccurrenceId(row.occurrence))!,
  );
  return { accounts, occurrences, rows };
}

export type PlannerView = ReturnType<typeof createPlannerView>;
export type PlannerOccurrenceRow = PlannerView["occurrences"][number];
export type PlannerViewRow = PlannerView["rows"][number];

/** Keep the original totals and only headings with at least one matching event. */
export function filterPlannerRows(
  rows: readonly PlannerViewRow[],
  query: string,
  locale: string,
): readonly PlannerViewRow[] {
  const needle = query.trim().toLocaleLowerCase(locale);
  if (!needle) return rows;
  const result: PlannerViewRow[] = [];
  let header: Extract<PlannerViewRow, { kind: "header" }> | undefined;
  for (const row of rows) {
    if (row.kind === "header") {
      header = row;
      continue;
    }
    const searchable = [
      row.occurrence.name,
      row.occurrence.description,
      row.accountName,
      row.categoryName,
      formatDateForSearch(row.occurrence.dueDate, locale),
      formatDateForSearch(row.occurrence.payOnDate, locale),
    ]
      .join(" ")
      .toLocaleLowerCase(locale);
    if (!searchable.includes(needle)) continue;
    if (header) {
      result.push(header);
      header = undefined;
    }
    result.push(row);
  }
  return result;
}

/** Account identity, not a mutable label, determines visible running balances. */
export function plannerAccountBalance(
  row: PlannerViewRow,
  accountId: string,
): number | null {
  if (
    row.kind !== "occurrence" ||
    (row.occurrence.accountId !== accountId &&
      (row.occurrence.direction !== "transfer" ||
        row.occurrence.transferToAccountId !== accountId))
  )
    return null;
  return (
    row.balances.find((account) => account.id === accountId)?.balance ?? null
  );
}
