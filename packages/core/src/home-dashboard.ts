import { z } from "zod";
import { uuidSchema } from "./primitives.js";

/** A bounded recent-items window, independent of the number of owned records. */
export const homeDashboardRequestSchema = z.strictObject({
  recentLimit: z.number().int().min(1).max(50),
});
const label = z.string().refine((value) => value.trim().length > 0);
const recent = z.strictObject({
  id: uuidSchema,
  budgetId: uuidSchema,
  budgetName: label,
  label,
});
function uniqueItems<Row extends z.ZodType<{ id: string }>>(row: Row) {
  return z
    .array(row)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
}
/** Null receipt labels are translated at the presentation boundary. */
export const homeDashboardResultSchema = z.strictObject({
  recentReceipts: uniqueItems(recent.extend({ label: label.nullable() })),
  recentShoppingLists: uniqueItems(recent),
  recentRecipes: uniqueItems(recent),
  themes: uniqueItems(z.strictObject({ id: uuidSchema, name: label })),
  iconSets: uniqueItems(z.strictObject({ id: uuidSchema, name: label })),
});
export type HomeDashboardRequest = z.infer<typeof homeDashboardRequestSchema>;
export type HomeDashboardResult = z.infer<typeof homeDashboardResultSchema>;

/** Detach and freeze shared Home state before publishing it to multiple cards. */
export function homeDashboardSnapshot(
  input: unknown,
): Readonly<HomeDashboardResult> {
  const result = homeDashboardResultSchema.parse(input);
  for (const rows of Object.values(result)) {
    rows.forEach((row) => Object.freeze(row));
    Object.freeze(rows);
  }
  return Object.freeze(result);
}

/** Each recent collection honors the requested window; owned assets have no quota. */
export function matchesHomeDashboardRequest(
  request: unknown,
  result: unknown,
): boolean {
  const expected = homeDashboardRequestSchema.safeParse(request);
  const actual = homeDashboardResultSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    actual.data.recentReceipts.length <= expected.data.recentLimit &&
    actual.data.recentShoppingLists.length <= expected.data.recentLimit &&
    actual.data.recentRecipes.length <= expected.data.recentLimit
  );
}
