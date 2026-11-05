import { z } from "zod";

export const budgetGridColumnSchema = z.enum([
  "name",
  "theme",
  "iconSet",
  "sharing",
]);
const columnSchema = z.strictObject({
  colId: budgetGridColumnSchema,
  hide: z.boolean(),
  // Bounded CSS pixels, not financial data. Flex layouts omit measured widths.
  width: z.number().int().min(60).max(10000).optional(),
});
export const budgetGridLayoutSchema = z
  .strictObject({
    version: z.literal(2),
    sizingMode: z.enum(["flex", "autoSize"]),
    autoSizedOnce: z.boolean(),
    columns: z.array(columnSchema).length(4),
  })
  .refine(
    (layout) =>
      new Set(layout.columns.map((column) => column.colId)).size === 4,
  )
  .refine(
    (layout) =>
      layout.sizingMode !== "flex" ||
      layout.columns.every((column) => column.width === undefined),
  );
export const gridLayoutsSchema = z.strictObject({
  budgets: budgetGridLayoutSchema.optional(),
});
export type BudgetGridLayout = z.infer<typeof budgetGridLayoutSchema>;
export type BudgetGridColumn = z.infer<typeof budgetGridColumnSchema>;
export type GridLayouts = z.infer<typeof gridLayoutsSchema>;

export function defaultBudgetGridLayout(mobile: boolean): BudgetGridLayout {
  return {
    version: 2,
    sizingMode: mobile ? "autoSize" : "flex",
    autoSizedOnce: false,
    columns: budgetGridColumnSchema.options.map((colId) => ({
      colId,
      hide: false,
    })),
  };
}

/** Invalid positions leave the layout untouched; the drag handle is never persisted. */
export function reorderBudgetGridColumns(
  input: BudgetGridLayout,
  from: number,
  to: number,
): BudgetGridLayout {
  const layout = budgetGridLayoutSchema.parse(input);
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= 4 ||
    to >= 4
  )
    return layout;
  const [column] = layout.columns.splice(from, 1);
  layout.columns.splice(to, 0, column!);
  return layout;
}

/** Only fixed-width layouts retain a user's measured widths. */
export function resizeBudgetGrid(
  input: BudgetGridLayout,
  mode: BudgetGridLayout["sizingMode"],
): BudgetGridLayout {
  const layout = budgetGridLayoutSchema.parse(input);
  return budgetGridLayoutSchema.parse({
    ...layout,
    sizingMode: mode,
    autoSizedOnce: false,
    columns: layout.columns.map(({ colId, hide }) => ({ colId, hide })),
  });
}

export interface MeasuredGridColumn {
  colId: string;
  hide?: boolean | null;
  width?: number | null;
}
/** Adapt grid measurements without retaining library internals or non-data columns. */
export function captureBudgetGridLayout(
  input: BudgetGridLayout,
  columns: readonly MeasuredGridColumn[],
): BudgetGridLayout {
  const layout = budgetGridLayoutSchema.parse(input);
  return budgetGridLayoutSchema.parse({
    ...layout,
    columns: columns
      .filter(
        (column) => budgetGridColumnSchema.safeParse(column.colId).success,
      )
      .map((column) => ({
        colId: column.colId,
        hide: column.hide ?? false,
        ...(layout.sizingMode === "autoSize" && column.width != null
          ? { width: Math.max(60, Math.min(10000, Math.round(column.width))) }
          : {}),
      })),
  });
}
