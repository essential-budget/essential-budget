import type { SavedChartPreferences } from "../src/chart-preferences.js";
import type { SavedViewAccountReference } from "../src/view-account-reference.js";
export const chartReferenceId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export function chartPreferencesFixture(): Extract<
  SavedChartPreferences,
  { version: 1 }
> {
  const active: SavedViewAccountReference = {
    kind: "account",
    budgetId: chartReferenceId(20),
    accountId: chartReferenceId(2200),
  };
  const historical: SavedViewAccountReference = {
    kind: "historical-account",
    budgetId: chartReferenceId(20),
    accountId: chartReferenceId(26000),
  };
  return {
    version: 1,
    report: "cashflow-sankey",
    period: "payperiod",
    legend: { width: 400.5, height: 0 },
    accountBalance: { hiddenAccounts: [{ ...active }, { ...historical }] },
    cashFlowBars: {
      hiddenAccounts: [{ ...active, budgetId: chartReferenceId(21) }],
      showTrendLine: false,
      normalizeBarHeights: true,
    },
    unresolvedExpenses: {
      hiddenAccounts: [],
      showDateRangeExpenses: true,
      normalizeBarHeights: false,
    },
    category: {
      hiddenAccounts: [{ ...active }],
      showIndividualEvents: true,
      includeEventName: false,
      displayLevels: {
        accounts: true,
        categories: false,
        subcategories: true,
        items: true,
      },
    },
    sankey: {
      hiddenAccounts: [{ ...active }, { ...historical }],
      displayLevels: {
        incomeCategories: false,
        incomeSubcategories: true,
        incomeItems: true,
        accounts: true,
        expenseCategories: true,
        expenseSubcategories: true,
        expenseItems: false,
      },
      showInnerLabels: true,
      showAmountsInDiagram: true,
      showPercentagesInDiagram: false,
      percentDecimals: 4,
      nodePaddingEm: 1.21875,
      nodeWidthEm: 1.8125,
      columnSpacingEm: 13.75,
      showIndividualIncomeEvents: true,
      includeIncomeEventName: false,
      showIndividualExpenseEvents: false,
      includeExpenseEventName: true,
    },
    receiptSpending: { groupBy: "departments" },
    receiptPrices: { labelBy: "product" },
  };
}
