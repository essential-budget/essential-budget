import { z } from "zod";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { formatLocaleSchema } from "./localization.js";
import { presentBudgetReportForecast } from "./occurrence-presentation.js";
import { occurrenceProjectionSchema } from "./occurrence-projection.js";
import type { OccurrenceView } from "./occurrence-state.js";
import { dateOnlySchema } from "./primitives.js";
import { prepareReportBalances } from "./report-balances.js";
import { reportDateFacts } from "./report-data.js";
import { reportPresentationRows } from "./report-view.js";

const forecastOptionsSchema = z.strictObject({
  until: dateOnlySchema,
  locale: formatLocaleSchema,
  dark: z.boolean(),
});

/** Prepare once per coherent view/options; period and visibility changes reuse this result. */
export function prepareReportForecast(view: OccurrenceView, options: unknown) {
  const { until, locale, dark } = forecastOptionsSchema.parse(options);
  const presentation = presentBudgetReportForecast(view, until, locale);
  const projection = parseFrozenOccurrenceValue(occurrenceProjectionSchema, {
    openOccurrences: presentation.openOccurrences,
    history: presentation.history,
  });
  const dateFacts = reportDateFacts(projection);
  return Object.freeze({
    ...presentation,
    ...projection,
    budgetId: view.data.budgetId,
    rows: reportPresentationRows(
      view,
      { ...presentation, ...projection },
      dark,
    ),
    dateFacts: Object.freeze({
      ...dateFacts,
      incomeDates: Object.freeze(dateFacts.incomeDates),
    }),
    balances: prepareReportBalances({
      budgetId: view.data.budgetId,
      accounts: presentation.accounts,
      openOccurrences: projection.openOccurrences,
    }),
  });
}
export type ReportForecast = ReturnType<typeof prepareReportForecast>;
