import {
  plannerGridColumnKey,
  resolvePlannerGridPreferences,
  type plannerFieldSchema,
} from "./planner-preferences.js";
import { plannerAccountBalance, type PlannerView } from "./planner-view.js";
import type { PlannerGrouping } from "./planner.js";
import { reportTableSchema, type ReportTable } from "./report-table.js";
import type { z } from "zod";

type Field = z.infer<typeof plannerFieldSchema>;
type Cell = Extract<
  ReportTable["rows"][number],
  { kind: "record" }
>["cells"][number];
const text = (value: string): Cell => ({ kind: "text", value });
const money = (value: number | null): Cell =>
  value === null ? null : { kind: "money", value };

/** Capture already-calculated rows after search, retaining their complete forecast totals. */
export function plannerReportTable(input: {
  budgetId: string;
  title: string;
  currency: string;
  formatLocale: string;
  preferences: unknown;
  view: {
    readonly accounts: readonly PlannerView["accounts"][number][];
    readonly rows: readonly PlannerView["rows"][number][];
  };
  labels: {
    columns: Record<Field, string>;
    directions: Record<"income" | "expense" | "transfer", string>;
    yes: string;
    no: string;
    paid: string;
    group(grouping: PlannerGrouping, start: string): string;
  };
}): ReportTable {
  const { view, labels } = input;
  const layout = resolvePlannerGridPreferences(
    input.preferences,
    {
      budgetId: input.budgetId,
      accountIds: view.accounts.map((row) => row.id),
    },
    false,
  );
  const visible = layout.columns.filter((column) => !column.hidden);
  const accounts = new Map(
    view.accounts.map((account) => [account.id, account]),
  );
  return reportTableSchema.parse({
    format: "essential-budget-report-table-v1",
    source: "planner",
    title: input.title,
    currency: input.currency,
    formatLocale: input.formatLocale,
    columns: visible.map((column) => ({
      id: plannerGridColumnKey(column),
      label:
        column.kind === "field"
          ? labels.columns[column.field]
          : accounts.get(column.accountId)!.name,
      kind:
        column.kind !== "field" || column.field === "amount" ? "money" : "text",
    })),
    rows: view.rows.map((row) => {
      if (row.kind === "header")
        return {
          kind: "section",
          id: row.id,
          label: labels.group(row.grouping, row.start),
          income: row.income,
          expense: row.expense,
          difference: row.difference,
        };
      const fields: Record<Field, Cell> = {
        type: text(labels.directions[row.occurrence.direction]),
        category: text(row.categoryName),
        name: text(row.occurrence.name),
        account: text(row.accountName),
        // Retained report amount is the full effective amount, not the remaining badge.
        amount: money(row.occurrence.effectiveAmount),
        due: text(row.moved ? row.displayPayOn : row.displayDue),
        status: row.occurrence.status === "pending" ? text(labels.paid) : null,
        automatic: text(row.autoPay ? labels.yes : labels.no),
      };
      return {
        kind: "record",
        id: row.id,
        cells: visible.map((column) =>
          column.kind === "field"
            ? fields[column.field]
            : money(plannerAccountBalance(row, column.accountId)),
        ),
      };
    }),
  });
}
