import { z } from "zod";
import { chartPeriodSchema } from "./chart-preferences.js";
import { formatLocaleSchema } from "./localization.js";
import { dateOnlySchema, sumMinorUnits } from "./primitives.js";
import { upcomingReportExpenses } from "./report-data.js";
import type { ReportForecast } from "./report-forecast.js";
import { reportNavigation } from "./report-navigation.js";
import type { ReportViewRow } from "./report-view.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

const optionsSchema = z.strictObject({
  period: chartPeriodSchema,
  today: dateOnlySchema,
  offset: z.number().int().nonnegative(),
  locale: formatLocaleSchema,
  hiddenAccounts: savedViewAccountReferencesSchema.default([]),
  showDateRangeExpenses: z.boolean().default(false),
});

/** One filtered membership drives both navigation and bills; anchors stay full-budget. */
export function prepareUnresolvedReport(
  forecast: ReportForecast,
  optionsInput: unknown,
) {
  const options = optionsSchema.parse(optionsInput);
  const hidden = new Set(
    options.hiddenAccounts
      .filter(
        (reference) =>
          reference.kind === "account" &&
          reference.budgetId === forecast.budgetId,
      )
      .map((reference) => reference.accountId),
  );
  const flows = new Map(forecast.flows.map((flow) => [flow.id, flow]));
  const rows = forecast.rows.filter(
    (row): row is Extract<ReportViewRow, { kind: "occurrence" }> =>
      row.kind === "occurrence" &&
      row.direction === "expense" &&
      !hidden.has(row.occurrence.accountId) &&
      (options.showDateRangeExpenses ||
        !flows.get(row.occurrence.flowId)!.spansPeriod),
  );
  const projection = {
    openOccurrences: rows.map((row) => row.occurrence),
    history: [],
  };
  const navigation = reportNavigation(
    projection,
    {
      period: options.period,
      baseDate: options.today,
      offset: options.offset,
      dataType: "unresolved-expenses",
      previousMode: "current",
    },
    forecast.dateFacts,
  );
  const summary = upcomingReportExpenses(projection, {
    range: navigation.range,
    today: options.today,
    offset: options.offset,
  });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const counts = new Map<string, number>();
  const bills = summary.bills.map((bill) => {
    const row = byKey.get(bill.key)!;
    const count = (counts.get(row.name) ?? 0) + 1;
    counts.set(row.name, count);
    return Object.freeze({
      row,
      key: bill.key,
      amount: bill.amount,
      daysUntil: bill.daysUntil,
      urgency: bill.urgency,
      displayName: count === 1 ? row.name : `${row.name} (${count})`,
    });
  });
  const collator = new Intl.Collator(options.locale, { sensitivity: "base" });
  const groups = new Map<string, typeof bills>();
  for (const bill of bills) {
    const id = bill.row.occurrence.accountId;
    const members = groups.get(id) ?? [];
    members.push(bill);
    groups.set(id, members);
  }
  const accounts = [...groups].map(([id, members]) =>
    Object.freeze({
      id,
      name: members[0]!.row.account.name,
      totalAmount: sumMinorUnits(members.map((bill) => bill.amount)),
      bills: Object.freeze(
        members.toSorted(
          (a, b) =>
            collator.compare(a.displayName, b.displayName) ||
            a.key.localeCompare(b.key, "en"),
        ),
      ),
    }),
  );
  return Object.freeze({
    navigation: Object.freeze({
      ...navigation,
      range: Object.freeze(navigation.range),
      previousRange:
        navigation.previousRange && Object.freeze(navigation.previousRange),
      nextRange: navigation.nextRange && Object.freeze(navigation.nextRange),
    }),
    bills: Object.freeze(bills),
    accounts: Object.freeze(
      accounts.toSorted(
        (a, b) =>
          collator.compare(a.name, b.name) || a.id.localeCompare(b.id, "en"),
      ),
    ),
    totalAmount: summary.totalAmount,
    averageAmount: summary.averageAmount,
    largestAmount: summary.largestAmount,
    criticalCount: summary.criticalCount,
  });
}
export type UnresolvedReport = ReturnType<typeof prepareUnresolvedReport>;
export type UnresolvedReportBill = UnresolvedReport["bills"][number];
