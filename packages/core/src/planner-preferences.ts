import { z } from "zod";
import type { MeasuredGridColumn } from "./grid-preferences.js";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import {
  savedViewAccountReferenceSchema,
  viewAccountReferenceKey,
} from "./view-account-reference.js";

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
  savedViewAccountReferenceSchema.extend(columnState),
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
export const savedPlannerPreferencesSchema = z
  .union([z.strictObject({}), configuredPlannerPreferencesSchema])
  .superRefine((value, context) => {
    if (!("grid" in value) || value.grid === undefined) return;
    const columns = new Set<string>();
    const sortIndices = new Set<number>();
    for (const column of value.grid.columns) {
      const identity =
        column.kind === "field"
          ? column.field
          : viewAccountReferenceKey(column);
      if (columns.has(identity))
        context.addIssue({ code: "custom", message: "duplicate_column" });
      columns.add(identity);
      if (column.sortIndex !== undefined && column.sortIndex !== null) {
        if (
          column.sort === undefined ||
          column.sort === null ||
          sortIndices.has(column.sortIndex)
        )
          context.addIssue({ code: "custom", message: "invalid_sort_index" });
        sortIndices.add(column.sortIndex);
      }
    }
  });
export type SavedPlannerPreferences = z.infer<
  typeof savedPlannerPreferencesSchema
>;
export function requireSavedPlannerPreferences(
  input: unknown,
): SavedPlannerPreferences {
  const parsed = savedPlannerPreferencesSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

export const plannerHeaderTypeSchema = z.number().int().min(0).max(5);
export const plannerHeaderGroups = [
  "none",
  "month",
  "week",
  "pay-period",
  "quarter",
  "year",
] as const;
export const plannerMaxEventsSchema = z
  .number()
  .int()
  .positive()
  .max(2147483647)
  .nullable();

export type SavedPlannerGrid = NonNullable<
  Extract<SavedPlannerPreferences, { version: 1 }>["grid"]
>;
export type SavedPlannerColumn = SavedPlannerGrid["columns"][number];
export const plannerGridScopeSchema = z.strictObject({
  budgetId: uuidSchema,
  accountIds: z
    .array(uuidSchema)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type PlannerGridScope = z.infer<typeof plannerGridScopeSchema>;

/** Account columns use source scope, never their current label or array position. */
export function plannerGridColumnKey(column: SavedPlannerColumn): string {
  return column.kind === "field"
    ? column.field
    : `account:${viewAccountReferenceKey(column)}`;
}
function savedGrid(
  input: SavedPlannerPreferences,
): SavedPlannerGrid | undefined {
  return "grid" in input ? input.grid : undefined;
}

/** Resolve a visible layout without discarding other budgets or reviving history. */
export function resolvePlannerGridPreferences(
  input: unknown,
  current: unknown,
  mobile: boolean,
) {
  const preferences = requireSavedPlannerPreferences(input);
  const scope = plannerGridScopeSchema.parse(current);
  const saved = savedGrid(preferences);
  const definitions: SavedPlannerColumn[] = [
    ...plannerFieldSchema.options.map((field): SavedPlannerColumn => ({
      kind: "field",
      field,
    })),
    ...scope.accountIds.map((accountId): SavedPlannerColumn => ({
      kind: "account",
      budgetId: scope.budgetId,
      accountId,
    })),
  ];
  const columns = [...(saved?.columns ?? [])];
  const known = new Set(columns.map(plannerGridColumnKey));
  for (let index = 0; index < definitions.length; index++) {
    const definition = definitions[index]!;
    const key = plannerGridColumnKey(definition);
    if (known.has(key)) continue;
    // Earlier definitions are already present, including retained historical keys.
    const preceding = index === 0 ? undefined : definitions[index - 1];
    const position =
      preceding === undefined
        ? 0
        : columns.findIndex(
            (column) =>
              plannerGridColumnKey(column) === plannerGridColumnKey(preceding),
          ) + 1;
    columns.splice(position, 0, {
      ...definition,
      hidden: saved !== undefined && definition.kind === "field",
    });
    known.add(key);
  }
  const accounts = new Set(scope.accountIds);
  return {
    sizingMode:
      saved?.sizingMode ?? (mobile ? ("autoSize" as const) : ("flex" as const)),
    autoSizedOnce: saved?.autoSizedOnce ?? false,
    columns: columns.filter(
      (column) =>
        column.kind === "field" ||
        (column.kind === "account" &&
          column.budgetId === scope.budgetId &&
          accounts.has(column.accountId)),
    ),
  };
}

/** Capture a complete current grid while preserving inactive saved column facts. */
export function capturePlannerGridPreferences(
  input: unknown,
  current: unknown,
  layout: unknown,
): SavedPlannerPreferences {
  const preferences = requireSavedPlannerPreferences(input);
  const active = resolvePlannerGridPreferences(preferences, current, false);
  const expected = new Map(
    active.columns.map((column) => [plannerGridColumnKey(column), column.kind]),
  );
  const next = savedGrid(
    requireSavedPlannerPreferences({ version: 1, grid: layout }),
  );
  if (
    !next ||
    next.columns.length !== expected.size ||
    next.columns.some(
      (column) => expected.get(plannerGridColumnKey(column)) !== column.kind,
    )
  )
    throw new DomainError("invalid_input");
  const columns = [...next.columns];
  const previous = savedGrid(preferences)?.columns ?? [];
  const positionOf = (column: SavedPlannerColumn) =>
    columns.findIndex(
      (value) => plannerGridColumnKey(value) === plannerGridColumnKey(column),
    );
  for (let index = 0; index < previous.length; index++) {
    const column = previous[index]!;
    if (expected.has(plannerGridColumnKey(column))) continue;
    const following = previous
      .slice(index + 1)
      .find((value) => positionOf(value) >= 0);
    const preceding = following
      ? undefined
      : previous
          .slice(0, index)
          .reverse()
          .find((value) => positionOf(value) >= 0);
    const position = following
      ? positionOf(following)
      : preceding
        ? positionOf(preceding) + 1
        : columns.length;
    columns.splice(position, 0, column);
  }
  return requireSavedPlannerPreferences({
    ...preferences,
    version: 1,
    grid: { ...next, columns },
  });
}

export type ResolvedPlannerGrid = ReturnType<
  typeof resolvePlannerGridPreferences
>;

/** Library-facing state is derived; the portable record retains optional/null facts. */
export function plannerGridColumns(layout: ResolvedPlannerGrid) {
  return layout.columns.map((column) => ({
    colId: plannerGridColumnKey(column),
    hide: column.hidden ?? false,
    ...(layout.sizingMode === "autoSize" && column.width !== undefined
      ? { width: column.width }
      : {}),
    pinned: column.pinned ?? null,
    sort: column.sort ?? null,
    sortIndex: column.sortIndex ?? null,
  }));
}

/** A move changes order; fixed-width measurement changes sizes without erasing other facts. */
export function capturePlannerGridMeasurements(
  layout: ResolvedPlannerGrid,
  measured: readonly MeasuredGridColumn[],
  intent: "measure" | "order" = "measure",
): ResolvedPlannerGrid {
  const lookup = new Map(
    layout.columns.map((column) => [plannerGridColumnKey(column), column]),
  );
  const columns = measured
    .filter((column) => column.colId !== "icon")
    .map((column) => {
      const prior = lookup.get(column.colId);
      if (!prior) throw new DomainError("invalid_input");
      return {
        ...prior,
        ...(column.hide != null && column.hide !== (prior.hidden ?? false)
          ? { hidden: column.hide }
          : {}),
        ...(intent === "measure" &&
        layout.sizingMode === "autoSize" &&
        column.width != null
          ? { width: column.width }
          : {}),
      };
    });
  if (columns.length !== lookup.size) throw new DomainError("invalid_input");
  requireSavedPlannerPreferences({ version: 1, grid: { ...layout, columns } });
  return { ...layout, columns };
}

export function reorderPlannerGridColumns(
  layout: ResolvedPlannerGrid,
  from: number,
  to: number,
): ResolvedPlannerGrid {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= layout.columns.length ||
    to >= layout.columns.length
  )
    return layout;
  const columns = [...layout.columns];
  const [column] = columns.splice(from, 1);
  columns.splice(to, 0, column!);
  return { ...layout, columns };
}

/** Reset current columns only; inactive identities remain in the complete saved record. */
export function resetPlannerGridLayout(
  input: unknown,
  current: unknown,
  mobile: boolean,
): ResolvedPlannerGrid {
  const active = new Set(
    resolvePlannerGridPreferences(input, current, mobile).columns.map(
      plannerGridColumnKey,
    ),
  );
  const defaults = resolvePlannerGridPreferences({}, current, mobile);
  return {
    ...defaults,
    columns: defaults.columns.filter((column) =>
      active.has(plannerGridColumnKey(column)),
    ),
  };
}
