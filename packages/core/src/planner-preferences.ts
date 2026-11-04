import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";

export const plannerFieldSchema = z.enum([
  "type",
  "category",
  "name",
  "account",
  "amount",
  "due",
  "status",
  "automatic",
]);
const layoutSizeSchema = z.number().positive().max(Number.MAX_SAFE_INTEGER);
const columnState = {
  hidden: z.boolean().nullable().optional(),
  width: layoutSizeSchema.optional(),
  flex: layoutSizeSchema.nullable().optional(),
  pinned: z.enum(["left", "right"]).nullable().optional(),
  sort: z.enum(["asc", "desc"]).nullable().optional(),
  sortIndex: countSchema.nullable().optional(),
};
const columnSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("field"),
    field: plannerFieldSchema,
    ...columnState,
  }),
  z.strictObject({
    kind: z.enum(["account", "historical-account"]),
    budgetId: uuidSchema,
    accountId: uuidSchema,
    ...columnState,
  }),
]);
const configuredPlannerPreferencesSchema = z.strictObject({
  version: z.literal(1),
  viewMode: z.enum(["grid", "calendar"]).optional(),
  forecastYears: countSchema.min(1).max(5).optional(),
  grid: z
    .strictObject({
      sizingMode: z.enum(["flex", "autoSize"]).optional(),
      autoSizedOnce: z.boolean().optional(),
      columns: z.array(columnSchema),
    })
    .optional(),
});
/** Empty means unspecified; account columns retain their source budget explicitly. */
export const savedPlannerPreferencesSchema = z.union([
  z.strictObject({}),
  configuredPlannerPreferencesSchema,
]);
export type SavedPlannerPreferences = z.infer<
  typeof savedPlannerPreferencesSchema
>;
export function requireSavedPlannerPreferences(
  input: unknown,
): SavedPlannerPreferences {
  const parsed = savedPlannerPreferencesSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const value = parsed.data;
  if (!("grid" in value) || value.grid === undefined) return value;
  const columns = new Set<string>();
  const sortIndices = new Set<number>();
  for (const column of value.grid.columns) {
    const identity =
      column.kind === "field"
        ? column.field
        : `${column.budgetId}:${column.accountId}`;
    if (columns.has(identity)) throw new DomainError("invalid_input");
    columns.add(identity);
    if (column.sortIndex !== undefined && column.sortIndex !== null) {
      if (
        column.sort === undefined ||
        column.sort === null ||
        sortIndices.has(column.sortIndex)
      )
        throw new DomainError("invalid_input");
      sortIndices.add(column.sortIndex);
    }
  }
  return value;
}
