import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { formatDate } from "./dates.js";
import {
  currencyToMajorUnits,
  formatCurrency,
  getDecimalPlaces,
} from "./money.js";
import { reportTableSchema, type ReportTable } from "./report-table.js";

export const reportWorkbookLabelsSchema = z.strictObject({
  worksheet: z
    .string()
    .min(1)
    .max(31)
    .regex(/^[^[\]:*?/\\'](?:[^[\]:*?/\\]*[^[\]:*?/\\'])?$/u)
    .refine((name) => name.toLowerCase() !== "history"),
  income: z.string().min(1),
  expense: z.string().min(1),
  difference: z.string().min(1),
});

/** Format limits, not product quotas; never write a partially truncated workbook. */
export function requireReportWorkbookSize(columns: number, rows: number): void {
  countSchema.positive().max(16384).parse(columns);
  countSchema.positive().max(1048576).parse(rows);
}

/** Preserve literal SpreadsheetML escapes and CR without formula or XML markup. */
export function reportWorkbookText(value: string): string {
  if (
    value.length > 32767 ||
    value.split("\n").length > 254 ||
    /[\u007f\ud800-\udfff\ufffe\uffff]/u.test(value) ||
    Array.from(value).some(
      (character) =>
        character.charCodeAt(0) < 32 && !"\t\n\r".includes(character),
    )
  )
    throw new DomainError("invalid_input");
  return value
    .replace(/_x[0-9a-f]{4}_/gi, (match) => `_x005F_${match.slice(1)}`)
    .replaceAll("\r", "_x000D_");
}

type Cell = Extract<
  ReportTable["rows"][number],
  { kind: "record" }
>["cells"][number];
function cellValue(cell: Cell, table: ReportTable) {
  if (cell === null)
    return { value: null, numFmt: "@", negative: false, width: 0 };
  if (cell.kind === "money") {
    const exact = currencyToMajorUnits(cell.value, table.currency);
    // Excel preserves only 15 significant decimal digits. Keep larger amounts
    // as exact decimal text; conversion here is exclusively an output boundary.
    const numeric = String(Math.abs(cell.value)).length <= 15;
    const precision = getDecimalPlaces(table.currency);
    return {
      value: numeric ? Number(exact) : exact,
      numFmt: numeric
        ? `#,##0${precision ? "." + "0".repeat(precision) : ""}`
        : "@",
      negative: cell.value < 0,
      width: exact.length,
    };
  }
  const text =
    cell.kind === "date"
      ? formatDate(cell.value, table.formatLocale, table.dateFormat)
      : cell.value;
  return {
    value: reportWorkbookText(text),
    numFmt: "@",
    negative: false,
    width: text.length,
  };
}
function columnWidth(
  column: ReportTable["columns"][number],
  length: number,
  source: ReportTable["source"],
) {
  if (column.id === "name") return Math.min(40, Math.max(15, length + 2));
  if (column.kind === "money") return Math.min(18, Math.max(12, length + 1));
  if (column.kind === "date" || column.id === "due")
    return Math.min(source === "planner" ? 25 : 20, Math.max(12, length + 2));
  if (column.id === "automatic") return 8;
  return Math.min(column.id === "status" ? 15 : 25, Math.max(10, length + 1));
}

/** Detached, typed workbook values; the platform alone owns the workbook library. */
export function prepareReportWorkbook(input: unknown, labelInput: unknown) {
  const table = reportTableSchema.parse(input),
    labels = reportWorkbookLabelsSchema.parse(labelInput);
  const size =
    1 +
    table.rows.reduce(
      (count, row) => count + (row.kind === "section" ? 2 : 1),
      0,
    );
  requireReportWorkbookSize(table.columns.length, size);
  // A localized generic worksheet name avoids private names and invalid sheet syntax.
  const worksheet = labels.worksheet;
  if (reportWorkbookText(worksheet) !== worksheet)
    throw new DomainError("invalid_input");
  const widths = table.columns.map((column) => column.label.length);
  const headers = table.columns.map((column) =>
    reportWorkbookText(column.label),
  );
  const rows = table.rows.map((row) => {
    if (row.kind === "section") {
      const totals = [
        { label: labels.income, value: row.income },
        { label: labels.expense, value: row.expense },
        { label: labels.difference, value: row.difference },
      ].map(({ label, value }, index) => ({
        text: `${index ? " | " : ""}${label}: ${formatCurrency(value, table.currency, table.formatLocale)}`,
        negative: index === 2 && value < 0,
      }));
      // One rich-text cell must satisfy the combined cell limit too.
      reportWorkbookText(totals.map((part) => part.text).join(""));
      return {
        kind: "section" as const,
        label: reportWorkbookText(row.label),
        totals: totals.map((part) => ({
          ...part,
          text: reportWorkbookText(part.text),
        })),
      };
    }
    const cells = row.cells.map((cell, index) => {
      const value = cellValue(cell, table);
      widths[index] = Math.max(widths[index]!, value.width);
      return value;
    });
    return { kind: "record" as const, cells };
  });
  return {
    worksheet,
    headers,
    rows,
    widths: table.columns.map((column, index) =>
      columnWidth(column, widths[index]!, table.source),
    ),
  };
}
export type ReportWorkbook = ReturnType<typeof prepareReportWorkbook>;
