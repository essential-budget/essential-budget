import {
  prepareReportForecast,
  prepareSankeyReport,
  type SavedChartPreferences,
} from "@essential-budget/platform";
import { categoryData } from "./report-category-fixture.js";

export const sankeyId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const sankeyLevels = {
  incomeCategories: false,
  incomeSubcategories: false,
  incomeItems: false,
  accounts: false,
  expenseCategories: false,
  expenseSubcategories: false,
  expenseItems: false,
};
export function sankeyData() {
  const data = categoryData(true),
    flow = data.flows[0]!,
    schedule = flow.schedules[0]!;
  data.categories.push({
    ...data.categories[0]!,
    id: sankeyId(7),
    name: "Income",
    type: "income",
    parentId: null,
  });
  data.flows.push({
    ...flow,
    id: sankeyId(13),
    name: "Synthetic income",
    categoryId: sankeyId(7),
    schedules: [
      {
        ...schedule,
        id: sankeyId(34),
        flowId: sankeyId(13),
        amount: 1000,
        kind: "one-time",
        oneTimeDate: "2026-01-05",
        startDate: null,
        endDate: null,
        intervalEvery: null,
        monthDays: [],
        weekdays: [],
        resolvedPositions: [],
      },
    ],
  });
  return data;
}
export function sankeyFixture(
  preferences: NonNullable<
    Extract<SavedChartPreferences, { version: 1 }>["sankey"]
  > = {},
  data = sankeyData(),
  period = "monthly",
) {
  return prepareSankeyReport(
    prepareReportForecast(
      { data, committed: [], pending: [] },
      {
        until: "2026-01-31",
        locale: "en-US",
        dark: false,
      },
    ),
    { period, today: "2026-01-12", offset: 0, preferences },
  );
}
