import { gridLayoutsSchema } from "./grid-preferences.js";
import { z } from "zod";
import { DomainError } from "./primitives.js";
import { dateStyleSchema } from "./dates.js";

export const fontScaleSchema = z.number().min(0.75).max(2);
/** Retained report destinations exclude removed community comparisons. */
export const reportIdSchema = z.enum([
  "subscriptions",
  "account-balance",
  "category",
  "unresolved-expenses",
  "cashflow-bars",
  "cashflow-sankey",
  "insights",
  "receipt-spending",
  "receipt-prices",
  "receipt-stores",
  "receipt-recap",
]);
export const budgetDestinationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("planner") }),
  z.strictObject({ kind: z.literal("calendar") }),
  z.strictObject({ kind: z.literal("report"), report: reportIdSchema }),
]);
export type BudgetDestination = z.infer<typeof budgetDestinationSchema>;
/** Absence means unspecified; parsing never fills feature defaults. */
export const savedDisplayPreferencesSchema = z.union([
  z.strictObject({}),
  z.strictObject({
    version: z.literal(1),
    fontScale: fontScaleSchema.optional(),
    dateFormat: dateStyleSchema.optional(),
    gridLayouts: gridLayoutsSchema.optional(),
    budgetDestination: budgetDestinationSchema.optional(),
  }),
]);
export type SavedDisplayPreferences = z.infer<
  typeof savedDisplayPreferencesSchema
>;
export function requireSavedDisplayPreferences(
  input: unknown,
): SavedDisplayPreferences {
  const parsed = savedDisplayPreferencesSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
