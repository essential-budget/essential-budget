import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  chartPeriodSchema,
  requireSavedChartPreferences,
  savedChartPreferencesSchema,
} from "../src/chart-preferences.js";
import { reportIdSchema } from "../src/display-preferences.js";
import {
  chartPreferencesFixture,
  chartReferenceId,
} from "./chart-preferences-fixture.js";

describe("retained chart controls and account visibility", () => {
  it("preserves exact complete choices, absent defaults and supported reports/periods", () => {
    const values = [
      {},
      { version: 1 },
      { version: 1, sankey: undefined },
      { version: 1, sankey: {} },
      chartPreferencesFixture(),
      ...reportIdSchema.options.map((report) => ({ version: 1, report })),
      ...chartPeriodSchema.options.map((period) => ({ version: 1, period })),
      {
        version: 1,
        legend: { width: 0, height: 600 },
        sankey: {
          nodePaddingEm: 0.9375,
          nodeWidthEm: 0.625,
          columnSpacingEm: 6.25,
          percentDecimals: 0,
        },
      },
      {
        version: 1,
        legend: {},
        sankey: {
          nodePaddingEm: 3.75,
          nodeWidthEm: 12.5,
          columnSpacingEm: 31.25,
        },
      },
      {
        version: 1,
        sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.5 },
        receiptSpending: { groupBy: "stores" },
        receiptPrices: { labelBy: "receipt" },
      },
      { version: 1, sankey: { nodeWidthEm: 12.5 } },
      { version: 1, sankey: { columnSpacingEm: 6.25 } },
      { version: 1, sankey: { nodeWidthEm: 7, columnSpacingEm: 10 } },
      { version: 1, sankey: { nodeWidthEm: 3.72, columnSpacingEm: 6.72 } },
      { version: 1, sankey: { nodeWidthEm: 7.1, columnSpacingEm: 10.11 } },
      { version: 1, sankey: { nodeWidthEm: 7.01, columnSpacingEm: 10.1 } },
    ];
    for (const input of values) {
      const before = JSON.stringify(input);
      expect(savedChartPreferencesSchema.parse(input)).toEqual(input);
      const result = requireSavedChartPreferences(input);
      expect(result).toEqual(input);
      expect(result).not.toBe(input);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
  it("compares layout dimensions exactly even when another consumer changes decimal precision", () => {
    const precision = Decimal.precision;
    try {
      Decimal.set({ precision: 2 });
      const input = {
        version: 1,
        sankey: { nodeWidthEm: 7.123, columnSpacingEm: 10.123 },
      };
      expect(requireSavedChartPreferences(input)).toEqual(input);
      expect(() =>
        requireSavedChartPreferences({
          ...input,
          sankey: { ...input.sankey, columnSpacingEm: 10.122 },
        }),
      ).toThrow("invalid_input");
    } finally {
      Decimal.set({ precision });
    }
  });
  it("distinguishes equal account IDs in different budgets while retaining historical variants", () => {
    const reference = {
      kind: "account",
      budgetId: chartReferenceId(20),
      accountId: chartReferenceId(2200),
    };
    const input = {
      version: 1,
      accountBalance: {
        hiddenAccounts: [
          reference,
          { ...reference, budgetId: chartReferenceId(21) },
          {
            ...reference,
            kind: "historical-account",
            accountId: chartReferenceId(26000),
          },
        ],
      },
    };
    expect(requireSavedChartPreferences(input)).toEqual(input);
  });
  it.each(
    [
      null,
      [],
      { report: "insights" },
      { version: 2 },
      { version: 1, actorId: chartReferenceId(1) },
      { version: 1, report: "receipt-area" },
      { version: 1, report: "cashflow" },
      { version: 1, period: "forever" },
      { version: 1, legend: null },
      { version: 1, legend: { width: -1 } },
      { version: 1, legend: { height: 601 } },
      { version: 1, sankey: null },
      { version: 1, sankey: { percentDecimals: 5 } },
      { version: 1, sankey: { percentDecimals: 0.1 } },
      { version: 1, sankey: { nodePaddingEm: 0.9374 } },
      { version: 1, sankey: { nodePaddingEm: 3.7501 } },
      { version: 1, sankey: { nodeWidthEm: 0.6249 } },
      { version: 1, sankey: { nodeWidthEm: 12.5001 } },
      { version: 1, sankey: { columnSpacingEm: 6.2499 } },
      { version: 1, sankey: { columnSpacingEm: 31.2501 } },
      { version: 1, sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.49 } },
      { version: 1, sankey: { nodeWidthEm: 12.5, columnSpacingEm: 6.25 } },
      {
        version: 1,
        sankey: { nodeWidthEm: 7.000000000000001, columnSpacingEm: 10 },
      },
      { version: 1, sankey: { nodeWidthEm: 7.01, columnSpacingEm: 10.009 } },
      { version: 1, sankey: { displayLevels: { unexpected: true } } },
      { version: 1, category: { displayLevels: { accounts: null } } },
      { version: 1, receiptSpending: { groupBy: "location" } },
      { version: 1, receiptPrices: { labelBy: "community" } },
      { version: 1, cashFlowBars: { showTrendLine: "true" } },
      { version: 1, unresolvedExpenses: { normalizeBarHeights: null } },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [
            { kind: "account", accountId: chartReferenceId(2200) },
          ],
        },
      },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [
            {
              kind: "account",
              budgetId: chartReferenceId(20),
              accountId: "invalid",
            },
          ],
        },
      },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [
            {
              kind: "account",
              budgetId: chartReferenceId(20),
              accountId: chartReferenceId(2200),
              authority: true,
            },
          ],
        },
      },
      ...["account", "historical-account"].map((kind) => ({
        version: 1,
        sankey: {
          hiddenAccounts: [
            {
              kind: "account",
              budgetId: chartReferenceId(20),
              accountId: chartReferenceId(2200),
            },
            {
              kind,
              budgetId: chartReferenceId(20),
              accountId: chartReferenceId(2200),
            },
          ],
        },
      })),
    ].map((input) => ({ input })),
  )("rejects malformed, unsupported or ambiguous choices %#", ({ input }) => {
    expect(savedChartPreferencesSchema.safeParse(input).success).toBe(false);
    expect(() => requireSavedChartPreferences(input)).toThrow("invalid_input");
  });
});
