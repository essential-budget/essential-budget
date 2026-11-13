import { z } from "zod";
import { dateRangeSchema } from "./dates.js";
import { formatLocaleSchema } from "./localization.js";
import { sumMinorUnits } from "./primitives.js";
import type { ReportForecast } from "./report-forecast.js";
import { groupReportRows } from "./report-groups.js";
export type { ReportGroupNode as CategoryReportNode } from "./report-groups.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

const categoryReportOptionsSchema = z.strictObject({
  range: dateRangeSchema,
  locale: formatLocaleSchema,
  hiddenAccounts: savedViewAccountReferencesSchema.default([]),
});
/** Group an already coherent forecast without regenerating schedules or replacing archived labels. */
export function prepareCategoryReport(
  forecast: ReportForecast,
  optionsInput: unknown,
) {
  const { range, locale, hiddenAccounts } =
    categoryReportOptionsSchema.parse(optionsInput);
  const accounts = new Set(forecast.accounts.map((account) => account.id));
  const hidden = new Set(
    hiddenAccounts
      .filter(
        (reference) =>
          reference.kind === "account" &&
          reference.budgetId === forecast.budgetId &&
          accounts.has(reference.accountId),
      )
      .map((reference) => reference.accountId),
  );
  const events = forecast.rows.filter((row) => {
    const liveAccountId =
      row.kind === "history" ? row.history.accountId : row.occurrence.accountId;
    return (
      row.direction === "expense" &&
      row.status !== "deleted" &&
      row.payOnDate >= range.start &&
      row.payOnDate <= range.end &&
      (liveAccountId === null || !hidden.has(liveAccountId))
    );
  });
  return Object.freeze({
    range: Object.freeze(range),
    totalAmount: sumMinorUnits(events.map((row) => Math.abs(row.amount))),
    events: Object.freeze(events),
    nodes: groupReportRows(forecast, events, locale, "category"),
  });
}
export type CategoryReport = ReturnType<typeof prepareCategoryReport>;
