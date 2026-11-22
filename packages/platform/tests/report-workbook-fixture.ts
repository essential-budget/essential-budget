import type { ReportTable } from "@essential-budget/core/report-table";
export const workbookFixtureLabels = {
  worksheet: "Planner",
  income: "Income",
  expense: "Expenses",
  difference: "Difference",
};
export function workbookFixtureTable(extraRows = 0): ReportTable {
  return {
    format: "essential-budget-report-table-v1",
    source: "planner",
    title: "Synthetic workbook",
    currency: "USD",
    formatLocale: "en-US",
    columns: [
      { id: "name", label: "Flow", kind: "text" },
      { id: "amount", label: "Amount", kind: "money" },
      { id: "due", label: "Date", kind: "date" },
    ],
    rows: [
      {
        kind: "section",
        id: "month",
        label: "January",
        income: 100,
        expense: -200,
        difference: -100,
      },
      {
        kind: "record",
        id: "zero",
        cells: [
          { kind: "text", value: "=1+1" },
          { kind: "money", value: 0 },
          { kind: "date", value: "2026-01-02" },
        ],
      },
      {
        kind: "record",
        id: "negative",
        cells: [
          { kind: "text", value: "_x0041_\rCafé 👛" },
          { kind: "money", value: -123 },
          null,
        ],
      },
      {
        kind: "record",
        id: "large",
        cells: [
          { kind: "text", value: "https://example.test" },
          { kind: "money", value: Number.MAX_SAFE_INTEGER },
          null,
        ],
      },
      ...Array.from({ length: extraRows }, (_, index) => ({
        kind: "record" as const,
        id: `extra-${index}`,
        cells: [
          {
            kind: "text" as const,
            value: `Synthetic ${index} ${(index * 48271).toString(16)}`,
          },
          { kind: "money" as const, value: index - 2048 },
          { kind: "date" as const, value: "2026-02-01" },
        ],
      })),
    ],
  };
}
