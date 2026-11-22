import { z } from "zod";
import { historyStatusesSchema } from "./history-status.js";

export const budgetGridColumnSchema = z.enum([
  "name",
  "theme",
  "iconSet",
  "sharing",
]);
export const accountGridColumnSchema = z.enum([
  "name",
  "type",
  "description",
  "balance",
]);
export const flowGridColumnSchema = z.enum([
  "name",
  "type",
  "category",
  "account",
  "autoPay",
  "spansPeriod",
]);
export const historyGridColumnSchema = z.enum([
  "status",
  "name",
  "category",
  "account",
  "amount",
  "due",
  "paid",
  "actionDate",
]);
const columnSchema = z.strictObject({
  colId: z.string(),
  hide: z.boolean(),
  // Bounded CSS pixels, not financial data. Flex layouts omit measured widths.
  width: z.number().int().min(60).max(10000).optional(),
});
const layoutSchema = z
  .strictObject({
    version: z.literal(2),
    sizingMode: z.enum(["flex", "autoSize"]),
    autoSizedOnce: z.boolean(),
    columns: z.array(columnSchema),
  })
  .refine(
    (layout) =>
      new Set(layout.columns.map((item) => item.colId)).size ===
      layout.columns.length,
  )
  .refine(
    (layout) =>
      layout.sizingMode !== "flex" ||
      layout.columns.every((item) => item.width === undefined),
  );
export const budgetGridLayoutSchema = layoutSchema.safeExtend({
  columns: z
    .array(columnSchema.safeExtend({ colId: budgetGridColumnSchema }))
    .length(4),
});
export const accountGridLayoutSchema = layoutSchema.safeExtend({
  columns: z
    .array(columnSchema.safeExtend({ colId: accountGridColumnSchema }))
    .length(4),
});
export const flowGridLayoutSchema = layoutSchema.safeExtend({
  columns: z
    .array(columnSchema.safeExtend({ colId: flowGridColumnSchema }))
    .length(6),
});
export const historyGridLayoutSchema = layoutSchema.safeExtend({
  columns: z
    .array(columnSchema.safeExtend({ colId: historyGridColumnSchema }))
    .length(8),
  statuses: historyStatusesSchema.optional(),
});
export const gridLayoutsSchema = z.strictObject({
  budgets: budgetGridLayoutSchema.optional(),
  accounts: accountGridLayoutSchema.optional(),
  flows: flowGridLayoutSchema.optional(),
  history: historyGridLayoutSchema.optional(),
});
export type BudgetGridLayout = z.infer<typeof budgetGridLayoutSchema>;
export type AccountGridLayout = z.infer<typeof accountGridLayoutSchema>;
export type FlowGridLayout = z.infer<typeof flowGridLayoutSchema>;
export type HistoryGridLayout = z.infer<typeof historyGridLayoutSchema>;
export type BudgetGridColumn = z.infer<typeof budgetGridColumnSchema>;
export type AccountGridColumn = z.infer<typeof accountGridColumnSchema>;
export type FlowGridColumn = z.infer<typeof flowGridColumnSchema>;
export type HistoryGridColumn = z.infer<typeof historyGridColumnSchema>;
export type GridLayouts = z.infer<typeof gridLayoutsSchema>;
export type GridLayout =
  BudgetGridLayout | AccountGridLayout | FlowGridLayout | HistoryGridLayout;

function defaultLayout(mobile: boolean, columns: readonly string[]) {
  return {
    version: 2,
    sizingMode: mobile ? "autoSize" : "flex",
    autoSizedOnce: false,
    columns: columns.map((colId) => ({ colId, hide: false })),
  };
}
export function defaultBudgetGridLayout(mobile: boolean): BudgetGridLayout {
  return budgetGridLayoutSchema.parse(
    defaultLayout(mobile, budgetGridColumnSchema.options),
  );
}
export function defaultAccountGridLayout(mobile: boolean): AccountGridLayout {
  return accountGridLayoutSchema.parse(
    defaultLayout(mobile, accountGridColumnSchema.options),
  );
}
export function defaultFlowGridLayout(mobile: boolean): FlowGridLayout {
  return flowGridLayoutSchema.parse(
    defaultLayout(mobile, flowGridColumnSchema.options),
  );
}
export function defaultHistoryGridLayout(mobile: boolean): HistoryGridLayout {
  return historyGridLayoutSchema.parse(
    defaultLayout(mobile, historyGridColumnSchema.options),
  );
}
export function historyGridStatuses(
  input: unknown,
): z.infer<typeof historyStatusesSchema> {
  return (
    historyGridLayoutSchema.parse(input).statuses ?? ["resolved", "deleted"]
  );
}
/** Reset columns independently of the user's status filter. */
export function resetHistoryGrid(
  input: HistoryGridLayout,
  mobile: boolean,
): HistoryGridLayout {
  const layout = historyGridLayoutSchema.parse(input);
  return {
    ...defaultHistoryGridLayout(mobile),
    ...(layout.statuses === undefined ? {} : { statuses: layout.statuses }),
  };
}

/** Invalid positions leave the layout untouched; the drag handle is never persisted. */
function reorderColumns(layout: GridLayout, from: number, to: number) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= layout.columns.length ||
    to >= layout.columns.length
  )
    return layout;
  const columns: z.infer<typeof columnSchema>[] = [...layout.columns];
  const [column] = columns.splice(from, 1);
  columns.splice(to, 0, column!);
  return { ...layout, columns };
}
export function reorderBudgetGridColumns(
  input: BudgetGridLayout,
  from: number,
  to: number,
): BudgetGridLayout {
  return budgetGridLayoutSchema.parse(
    reorderColumns(budgetGridLayoutSchema.parse(input), from, to),
  );
}
export function reorderAccountGridColumns(
  input: AccountGridLayout,
  from: number,
  to: number,
): AccountGridLayout {
  return accountGridLayoutSchema.parse(
    reorderColumns(accountGridLayoutSchema.parse(input), from, to),
  );
}
export function reorderFlowGridColumns(
  input: FlowGridLayout,
  from: number,
  to: number,
): FlowGridLayout {
  return flowGridLayoutSchema.parse(
    reorderColumns(flowGridLayoutSchema.parse(input), from, to),
  );
}
export function reorderHistoryGridColumns(
  input: HistoryGridLayout,
  from: number,
  to: number,
): HistoryGridLayout {
  return historyGridLayoutSchema.parse(
    reorderColumns(historyGridLayoutSchema.parse(input), from, to),
  );
}

/** Only fixed-width layouts retain a user's measured widths. */
function resizeGrid(layout: GridLayout, mode: GridLayout["sizingMode"]) {
  return {
    ...layout,
    sizingMode: mode,
    autoSizedOnce: false,
    columns: layout.columns.map(({ colId, hide }) => ({ colId, hide })),
  };
}
export function resizeBudgetGrid(
  input: BudgetGridLayout,
  mode: BudgetGridLayout["sizingMode"],
): BudgetGridLayout {
  return budgetGridLayoutSchema.parse(
    resizeGrid(budgetGridLayoutSchema.parse(input), mode),
  );
}
export function resizeAccountGrid(
  input: AccountGridLayout,
  mode: AccountGridLayout["sizingMode"],
): AccountGridLayout {
  return accountGridLayoutSchema.parse(
    resizeGrid(accountGridLayoutSchema.parse(input), mode),
  );
}
export function resizeFlowGrid(
  input: FlowGridLayout,
  mode: FlowGridLayout["sizingMode"],
): FlowGridLayout {
  return flowGridLayoutSchema.parse(
    resizeGrid(flowGridLayoutSchema.parse(input), mode),
  );
}
export function resizeHistoryGrid(
  input: HistoryGridLayout,
  mode: HistoryGridLayout["sizingMode"],
): HistoryGridLayout {
  return historyGridLayoutSchema.parse(
    resizeGrid(historyGridLayoutSchema.parse(input), mode),
  );
}
export interface MeasuredGridColumn {
  colId: string;
  hide?: boolean | null;
  width?: number | null | undefined;
}
/** Adapt grid measurements without retaining library internals or non-data columns. */
function captureLayout(
  layout: GridLayout,
  columns: readonly MeasuredGridColumn[],
  allowed: readonly string[],
) {
  return {
    ...layout,
    columns: columns
      .filter((column) => allowed.includes(column.colId))
      .map((column) => ({
        colId: column.colId,
        hide: column.hide ?? false,
        ...(layout.sizingMode === "autoSize" && column.width != null
          ? { width: Math.max(60, Math.min(10000, Math.round(column.width))) }
          : {}),
      })),
  };
}
export function captureBudgetGridLayout(
  input: BudgetGridLayout,
  columns: readonly MeasuredGridColumn[],
): BudgetGridLayout {
  return budgetGridLayoutSchema.parse(
    captureLayout(
      budgetGridLayoutSchema.parse(input),
      columns,
      budgetGridColumnSchema.options,
    ),
  );
}
export function captureAccountGridLayout(
  input: AccountGridLayout,
  columns: readonly MeasuredGridColumn[],
): AccountGridLayout {
  return accountGridLayoutSchema.parse(
    captureLayout(
      accountGridLayoutSchema.parse(input),
      columns,
      accountGridColumnSchema.options,
    ),
  );
}
export function captureFlowGridLayout(
  input: FlowGridLayout,
  columns: readonly MeasuredGridColumn[],
): FlowGridLayout {
  return flowGridLayoutSchema.parse(
    captureLayout(
      flowGridLayoutSchema.parse(input),
      columns,
      flowGridColumnSchema.options,
    ),
  );
}
export function captureHistoryGridLayout(
  input: HistoryGridLayout,
  columns: readonly MeasuredGridColumn[],
): HistoryGridLayout {
  return historyGridLayoutSchema.parse(
    captureLayout(
      historyGridLayoutSchema.parse(input),
      columns,
      historyGridColumnSchema.options,
    ),
  );
}
