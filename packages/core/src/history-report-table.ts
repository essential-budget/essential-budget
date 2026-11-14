import {
  historyGridLayoutSchema,
  type HistoryGridColumn,
} from "./grid-preferences.js";
import { historyGridRows } from "./history-presentation.js";
import type { HistoryEntity } from "./history.js";
import type { DateStyle } from "./dates.js";
import { reportTableSchema, type ReportTable } from "./report-table.js";

type Cell = Extract<
  ReportTable["rows"][number],
  { kind: "record" }
>["cells"][number];
const text = (value: string): Cell => ({ kind: "text", value });
const date = (value: string | null): Cell =>
  value === null ? null : { kind: "date", value };

/** Callers supply every row of the captured search; live labels never replace snapshots. */
export function historyReportTable(input: {
  title: string;
  currency: string;
  formatLocale: string;
  dateFormat?: DateStyle;
  timeZone: string;
  layout: unknown;
  rows: readonly HistoryEntity[];
  labels: {
    columns: Record<HistoryGridColumn, string>;
    statuses: Record<HistoryEntity["status"], string>;
  };
}): ReportTable {
  const visible = historyGridLayoutSchema
    .parse(input.layout)
    .columns.filter((column) => !column.hide);
  return reportTableSchema.parse({
    format: "essential-budget-report-table-v1",
    source: "history",
    title: input.title,
    currency: input.currency,
    formatLocale: input.formatLocale,
    ...(input.dateFormat === undefined ? {} : { dateFormat: input.dateFormat }),
    columns: visible.map(({ colId }) => ({
      id: colId,
      label: input.labels.columns[colId],
      kind:
        colId === "amount"
          ? "money"
          : colId === "due" || colId === "paid" || colId === "actionDate"
            ? "date"
            : "text",
    })),
    rows: historyGridRows(input.rows, input.timeZone, false).map((row) => {
      const fields: Record<HistoryGridColumn, Cell> = {
        status: text(input.labels.statuses[row.status]),
        name: text(row.name),
        category: text(row.categoryName),
        account: text(row.accountName),
        amount: { kind: "money", value: row.amount },
        due: date(row.dueDate),
        paid: date(row.paidDate),
        actionDate: date(row.actionDate),
      };
      return {
        kind: "record",
        id: row.id,
        cells: visible.map(({ colId }) => fields[colId]),
      };
    }),
  });
}
