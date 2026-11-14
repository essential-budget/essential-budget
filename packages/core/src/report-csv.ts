import { formatDate } from "./dates.js";
import { currencyToMajorUnits } from "./money.js";
import { reportTableSchema } from "./report-table.js";
import { DomainError } from "./primitives.js";

/** CSV has no text type. Protect initial spreadsheet opening; re-saving is external. */
function textCell(value: string): string {
  // UTF-8 cannot represent unpaired UTF-16 surrogates without changing the data.
  if (/[\ud800-\udfff]/u.test(value)) throw new DomainError("invalid_input");
  const protectedValue =
    /^[\s\p{Cc}]*[=+\-@＝＋－＠]/u.test(value) || /^[\t\r\n]/u.test(value)
      ? `'${value}`
      : value;
  return `"${protectedValue.replaceAll('"', '""')}"`;
}

/** Yield complete RFC 4180 records for a platform-owned encoder and encrypted sink. */
export function* reportCsvRecords(input: unknown): Generator<string> {
  const table = reportTableSchema.parse(input);
  yield `${table.columns.map((column) => textCell(column.label)).join(",")}\r\n`;
  for (const row of table.rows) {
    // Spreadsheet-only grouping rows must not change the rectangular CSV table.
    if (row.kind === "section") continue;
    yield `${row.cells
      .map((cell) => {
        if (cell === null) return "";
        if (cell.kind === "money")
          return currencyToMajorUnits(cell.value, table.currency);
        return textCell(
          cell.kind === "date"
            ? formatDate(cell.value, table.formatLocale, table.dateFormat)
            : cell.value,
        );
      })
      .join(",")}\r\n`;
  }
}
