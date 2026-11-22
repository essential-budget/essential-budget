import { z } from "zod";
import { formatLocaleSchema } from "./localization.js";
import { dateStyleSchema } from "./dates.js";
import {
  currencySchema,
  dateOnlySchema,
  minorUnitsSchema,
  sumMinorUnits,
} from "./primitives.js";

const cellSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), value: z.string() }),
  z.strictObject({ kind: z.literal("money"), value: minorUnitsSchema }),
  z.strictObject({ kind: z.literal("date"), value: dateOnlySchema }),
]);
const columnSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(["text", "money", "date"]),
});
const rowSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("record"),
    id: z.string().min(1),
    cells: z.array(cellSchema.nullable()),
  }),
  z.strictObject({
    kind: z.literal("section"),
    id: z.string().min(1),
    label: z.string().min(1),
    income: minorUnitsSchema.nonnegative(),
    expense: minorUnitsSchema.nonpositive(),
    difference: minorUnitsSchema,
  }),
]);

/** A report contains selected financial values, never a complete recovery set. */
export const reportTableSchema = z
  .strictObject({
    format: z.literal("essential-budget-report-table-v1"),
    source: z.enum(["planner", "history"]),
    title: z.string().min(1),
    currency: currencySchema,
    formatLocale: formatLocaleSchema,
    dateFormat: dateStyleSchema.optional(),
    columns: z.array(columnSchema).min(1),
    rows: z.array(rowSchema),
  })
  .superRefine((table, context) => {
    const columns = new Set(table.columns.map((column) => column.id));
    const rows = new Set(table.rows.map((row) => row.id));
    if (
      columns.size !== table.columns.length ||
      rows.size !== table.rows.length
    )
      context.addIssue({ code: "custom", message: "duplicate_identity" });
    for (const row of table.rows) {
      if (row.kind === "section") {
        if (
          table.source !== "planner" ||
          row.difference !== sumMinorUnits([row.income, row.expense])
        )
          context.addIssue({ code: "custom", message: "invalid_section" });
      } else if (
        row.cells.length !== table.columns.length ||
        row.cells.some(
          (cell, index) =>
            cell !== null && cell.kind !== table.columns[index]!.kind,
        )
      ) {
        context.addIssue({ code: "custom", message: "invalid_cells" });
      }
    }
  });
export type ReportTable = z.infer<typeof reportTableSchema>;
