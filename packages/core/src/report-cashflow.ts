import { z } from "zod";
import { chartPeriodSchema } from "./chart-preferences.js";
import { formatLocaleSchema } from "./localization.js";
import { groupReportRows } from "./report-groups.js";
import { dateOnlySchema } from "./primitives.js";
import { reportPeriodData, type ReportEvent } from "./report-data.js";
import type { ReportForecast } from "./report-forecast.js";
import { reportNavigation } from "./report-navigation.js";
import type { ReportViewRow } from "./report-view.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

export const cashflowReportOptionsSchema = z.strictObject({
  period: chartPeriodSchema,
  today: dateOnlySchema,
  offset: z.number().int(),
  locale: formatLocaleSchema.default("en-US"),
  hiddenAccounts: savedViewAccountReferencesSchema.default([]),
});

/** Adapt shared period totals to original, actionable rows without recalculating money. */
export function prepareCashflowReport(
  forecast: ReportForecast,
  optionsInput: unknown,
) {
  const options = cashflowReportOptionsSchema.parse(optionsInput);
  const liveAccounts = new Set(forecast.accounts.map((account) => account.id));
  const hidden = new Set(
    options.hiddenAccounts
      .filter(
        (reference) =>
          reference.kind === "account" &&
          reference.budgetId === forecast.budgetId &&
          liveAccounts.has(reference.accountId),
      )
      .map((reference) => reference.accountId),
  );
  const visible = forecast.rows.filter((row) => {
    const accountId =
      row.kind === "history" ? row.history.accountId : row.occurrence.accountId;
    return accountId === null || !hidden.has(accountId);
  });
  // Retained cashflow navigation and pay anchors use the complete budget.
  const navigation = reportNavigation(
    { openOccurrences: forecast.openOccurrences, history: forecast.history },
    { period: options.period, baseDate: options.today, offset: options.offset },
    forecast.dateFacts,
  );
  const data = reportPeriodData(
    {
      openOccurrences: visible.flatMap((row) =>
        row.kind === "occurrence" ? [row.occurrence] : [],
      ),
      history: visible.flatMap((row) =>
        row.kind === "history" ? [row.history] : [],
      ),
    },
    navigation.range,
    options.period,
  );
  const byKey = new Map(visible.map((row) => [row.key, row]));
  const membership = (events: readonly ReportEvent[]) => {
    const rows: readonly ReportViewRow[] = Object.freeze(
      events
        .filter(
          (event) =>
            event.status !== "deleted" && event.direction !== "transfer",
        )
        .map((event) => byKey.get(event.key)!),
    );
    return {
      events: rows,
      incomeEvents: Object.freeze(
        rows.filter((row) => row.direction === "income"),
      ),
      expenseEvents: Object.freeze(
        rows.filter((row) => row.direction === "expense"),
      ),
    };
  };
  const members = membership(data.events);
  return Object.freeze({
    nodes: groupReportRows(
      forecast,
      members.events,
      options.locale,
      "cashflow",
    ),
    navigation: Object.freeze({
      ...navigation,
      range: Object.freeze(navigation.range),
      previousRange:
        navigation.previousRange && Object.freeze(navigation.previousRange),
      nextRange: navigation.nextRange && Object.freeze(navigation.nextRange),
    }),
    period: data.period,
    detail:
      data.period === "quarterly" || data.period === "yearly"
        ? ("aggregate" as const)
        : ("events" as const),
    income: data.income,
    expense: data.expense,
    net: data.net,
    ...members,
    bins: Object.freeze(
      data.bins.map((bin) =>
        Object.freeze({
          key: `${bin.start}:${bin.end}`,
          start: bin.start,
          end: bin.end,
          weekNumber: bin.weekNumber,
          income: bin.income,
          expense: bin.expense,
          net: bin.net,
          ...membership(bin.events),
        }),
      ),
    ),
  });
}
export type CashflowReport = ReturnType<typeof prepareCashflowReport>;
