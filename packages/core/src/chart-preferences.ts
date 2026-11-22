import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { reportIdSchema } from "./display-preferences.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

export const chartPeriodSchema = z.enum([
  "daily",
  "weekly",
  "payperiod",
  "monthly",
  "quarterly",
  "yearly",
]);
const hiddenAccounts = savedViewAccountReferencesSchema.optional();
const toggle = z.boolean().optional();
export const sankeyChartPreferencesSchema = z
  .strictObject({
    hiddenAccounts,
    displayLevels: z
      .strictObject({
        incomeCategories: toggle,
        incomeSubcategories: toggle,
        incomeItems: toggle,
        accounts: toggle,
        expenseCategories: toggle,
        expenseSubcategories: toggle,
        expenseItems: toggle,
      })
      .optional(),
    showInnerLabels: toggle,
    showAmountsInDiagram: toggle,
    showPercentagesInDiagram: toggle,
    percentDecimals: countSchema.max(4).optional(),
    nodePaddingEm: z.number().min(0.9375).max(3.75).optional(),
    nodeWidthEm: z.number().min(0.625).max(12.5).optional(),
    columnSpacingEm: z.number().min(6.25).max(31.25).optional(),
    showIndividualIncomeEvents: toggle,
    includeIncomeEventName: toggle,
    showIndividualExpenseEvents: toggle,
    includeExpenseEventName: toggle,
  })
  .superRefine(({ nodeWidthEm, columnSpacingEm }, context) => {
    if (nodeWidthEm !== undefined && columnSpacingEm !== undefined) {
      // Accepted em bounds use ordinary positive decimal notation. Compare the
      // integer shift and padded fractions exactly, without binary rounding.
      const [nodeWhole, nodeFraction = ""] = String(nodeWidthEm).split(".");
      const [columnWhole, columnFraction = ""] =
        String(columnSpacingEm).split(".");
      const shiftedWhole = Number(nodeWhole) + 3;
      const digits = Math.max(nodeFraction.length, columnFraction.length);
      if (
        shiftedWhole > Number(columnWhole) ||
        (shiftedWhole === Number(columnWhole) &&
          nodeFraction.padEnd(digits, "0") > columnFraction.padEnd(digits, "0"))
      )
        context.addIssue({
          code: "custom",
          path: ["columnSpacingEm"],
          message: "invalid_input",
        });
    }
  });
export const categoryChartPreferencesSchema = z.strictObject({
  hiddenAccounts,
  showIndividualEvents: toggle,
  includeEventName: toggle,
  displayLevels: z
    .strictObject({
      accounts: toggle,
      categories: toggle,
      subcategories: toggle,
      items: toggle,
    })
    .optional(),
});
const configuredChartPreferencesSchema = z.strictObject({
  version: z.literal(1),
  report: reportIdSchema.optional(),
  period: chartPeriodSchema.optional(),
  legend: z
    .strictObject({
      width: z.number().min(0).max(600).optional(),
      height: z.number().min(0).max(600).optional(),
    })
    .optional(),
  accountBalance: z.strictObject({ hiddenAccounts }).optional(),
  cashFlowBars: z
    .strictObject({
      hiddenAccounts,
      showTrendLine: toggle,
      normalizeBarHeights: toggle,
    })
    .optional(),
  unresolvedExpenses: z
    .strictObject({
      hiddenAccounts,
      showDateRangeExpenses: toggle,
      normalizeBarHeights: toggle,
    })
    .optional(),
  category: categoryChartPreferencesSchema.optional(),
  sankey: sankeyChartPreferencesSchema.optional(),
  receiptSpending: z
    .strictObject({ groupBy: z.enum(["departments", "stores"]).optional() })
    .optional(),
  receiptPrices: z
    .strictObject({ labelBy: z.enum(["receipt", "product"]).optional() })
    .optional(),
});
/** Saved choices never infer defaults, legacy units or resource authority. */
export const savedChartPreferencesSchema = z.union([
  z.strictObject({}),
  configuredChartPreferencesSchema,
]);
export type SavedChartPreferences = z.infer<typeof savedChartPreferencesSchema>;
export function requireSavedChartPreferences(
  input: unknown,
): SavedChartPreferences {
  const parsed = savedChartPreferencesSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
