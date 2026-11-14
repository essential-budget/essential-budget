import { describe, expect, it } from "vitest";
import {
  prepareReportWorkbook,
  reportWorkbookText,
  requireReportWorkbookSize,
} from "../src/report-workbook.js";
import type { ReportTable } from "../src/report-table.js";
import { decimalToMinorUnits, getDecimalPlaces } from "../src/money.js";
import { freeze } from "./fixtures.js";
import { commonEn, commonEs } from "../src/catalogs.js";
const labels = {
  worksheet: "Planner",
  income: "Income",
  expense: "Expenses",
  difference: "Difference",
};
function table(): ReportTable {
  return {
    format: "essential-budget-report-table-v1",
    source: "planner",
    title: "Synthetic budget",
    currency: "USD",
    formatLocale: "en-US",
    columns: [
      { id: "name", label: "Flow", kind: "text" },
      { id: "amount", label: "Amount", kind: "money" },
      { id: "due", label: "Due", kind: "date" },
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
        id: "first",
        cells: [
          { kind: "text", value: "=1+1" },
          { kind: "money", value: 0 },
          { kind: "date", value: "2026-01-02" },
        ],
      },
      {
        kind: "record",
        id: "second",
        cells: [
          { kind: "text", value: "_x0041_\rCafé 👛" },
          { kind: "money", value: -123 },
          null,
        ],
      },
    ],
  };
}
function recordCells(
  value: ReturnType<typeof prepareReportWorkbook>,
  index = 0,
) {
  const row = value.rows[index]!;
  if (row.kind !== "record") throw new Error("Expected fixture record");
  return row.cells;
}
describe("portable workbook preparation", () => {
  it.each([
    ["short", "2/1/26"],
    ["medium", "2 ene 2026"],
    ["long", "2 de enero de 2026"],
  ] as const)(
    "renders captured %s dates as text without changing the calendar value",
    (dateFormat, expected) => {
      const input = freeze({ ...table(), formatLocale: "es-ES", dateFormat });
      const result = prepareReportWorkbook(input, labels);
      expect(recordCells(result, 1)[2]).toMatchObject({
        value: expected,
        numFmt: "@",
      });
      expect(input.rows).toEqual(table().rows);
    },
  );
  it("retains selected order, exact zeros, date text and two-line section metadata", () => {
    const input = freeze(table());
    const result = prepareReportWorkbook(input, freeze(labels));
    expect(result.worksheet).toBe("Planner");
    expect(result.headers).toEqual(["Flow", "Amount", "Due"]);
    expect(result.rows[0]).toEqual({
      kind: "section",
      label: "January",
      totals: [
        { text: "Income: $1.00", negative: false },
        { text: " | Expenses: -$2.00", negative: false },
        { text: " | Difference: -$1.00", negative: true },
      ],
    });
    expect(recordCells(result, 1)).toEqual([
      { value: "=1+1", numFmt: "@", negative: false, width: 4 },
      { value: 0, numFmt: "#,##0.00", negative: false, width: 4 },
      { value: "Jan 2, 2026", numFmt: "@", negative: false, width: 11 },
    ]);
    expect(recordCells(result, 2)[0]!.value).toBe(
      "_x005F_x0041__x000D_Café 👛",
    );
    expect(recordCells(result, 2)[1]).toMatchObject({
      value: -1.23,
      negative: true,
    });
    expect(recordCells(result, 2)[2]).toEqual({
      value: null,
      numFmt: "@",
      negative: false,
      width: 0,
    });
    expect(result.widths).toEqual([17, 12, 13]);
  });
  it("captures caller-owned values and supplies complete Spanish totals", () => {
    const input = table();
    input.currency = "EUR";
    input.formatLocale = "es-ES";
    const text = {
      worksheet: "Planificador",
      income: "Ingresos",
      expense: "Gastos",
      difference: "Diferencia",
    };
    const result = prepareReportWorkbook(input, text);
    input.columns[0]!.label = "Changed";
    input.rows.length = 0;
    text.worksheet = "Changed";
    expect(result.headers[0]).toBe("Flow");
    expect(result.worksheet).toBe("Planificador");
    expect(result.rows[0]).toMatchObject({
      totals: [
        { text: "Ingresos: 1,00 €" },
        { text: " | Gastos: -2,00 €" },
        { text: " | Diferencia: -1,00 €" },
      ],
    });
    expect(recordCells(result, 1)[2]!.value).toBe("2 ene 2026");
  });
  it.each(["USD", "JPY", "JOD", "BHD"])(
    "preserves numeric precision and exact large amounts in %s",
    (currency) => {
      const input = table();
      input.currency = currency;
      input.columns = [{ id: "amount", label: "Amount", kind: "money" }];
      const values = [
        0,
        1,
        -1,
        999999999999999,
        -999999999999999,
        1000000000000000,
        -1000000000000000,
        Number.MAX_SAFE_INTEGER,
        Number.MIN_SAFE_INTEGER,
      ];
      input.rows = values.map((value, index) => ({
        kind: "record",
        id: String(index),
        cells: [{ kind: "money", value }],
      }));
      const result = prepareReportWorkbook(input, labels);
      values.forEach((minor, index) => {
        const cell = recordCells(result, index)[0]!;
        const decimal =
          typeof cell.value === "number"
            ? cell.value.toFixed(getDecimalPlaces(currency))
            : String(cell.value);
        expect(decimalToMinorUnits(decimal, currency)).toBe(minor);
        expect(typeof cell.value).toBe(
          String(Math.abs(minor)).length <= 15 ? "number" : "string",
        );
        expect(cell.negative).toBe(minor < 0);
        expect(cell.numFmt).toBe(
          typeof cell.value === "string"
            ? "@"
            : currency === "JPY"
              ? "#,##0"
              : "#,##0." + "0".repeat(getDecimalPlaces(currency)),
        );
      });
    },
  );
  it("keeps numbers and formula-looking user strings distinct across generated amounts", () => {
    const input = table();
    input.columns = input.columns.slice(0, 2);
    let seed = 17;
    const amounts = Array.from({ length: 1024 }, () => {
      seed = (seed * 48271) % 2147483647;
      return (seed % 2 ? -1 : 1) * seed * 399999;
    });
    input.rows = amounts.map((value, index) => ({
      kind: "record",
      id: String(index),
      cells: [
        {
          kind: "text",
          value: index % 2 ? "+SUM(1,2)" : "https://example.test",
        },
        { kind: "money", value },
      ],
    }));
    const result = prepareReportWorkbook(input, labels);
    amounts.forEach((value, index) => {
      const cells = recordCells(result, index);
      expect(typeof cells[0]!.value).toBe("string");
      expect(
        decimalToMinorUnits(Number(cells[1]!.value).toFixed(2), "USD"),
      ).toBe(value);
    });
  });
  it("retains bounded column widths without letting merged labels distort data columns", () => {
    const input = table();
    input.columns = [
      { id: "name", label: "N".repeat(50), kind: "text" },
      { id: "amount", label: "M".repeat(50), kind: "money" },
      { id: "due", label: "D".repeat(50), kind: "text" },
      { id: "automatic", label: "Automatic", kind: "text" },
      { id: "status", label: "S".repeat(50), kind: "text" },
      { id: "account", label: "A".repeat(50), kind: "text" },
    ];
    input.rows = [];
    expect(prepareReportWorkbook(input, labels).widths).toEqual([
      40, 18, 25, 8, 15, 25,
    ]);
    input.source = "history";
    expect(prepareReportWorkbook(input, labels).widths).toEqual([
      40, 18, 20, 8, 15, 25,
    ]);
    input.columns = input.columns.map((col) => ({ ...col, label: "X" }));
    expect(prepareReportWorkbook(input, labels).widths).toEqual([
      15, 12, 12, 8, 10, 10,
    ]);
  });
  it("retains empty and one-column reports and nonnegative section differences", () => {
    const input = table();
    input.columns = [input.columns[0]!];
    input.rows = [];
    expect(prepareReportWorkbook(input, labels)).toMatchObject({
      headers: ["Flow"],
      rows: [],
      widths: [15],
    });
    input.rows = [
      {
        kind: "section",
        id: "section",
        label: "Group",
        income: 123,
        expense: 0,
        difference: 123,
      },
    ];
    expect(prepareReportWorkbook(input, labels).rows[0]).toMatchObject({
      totals: [{ negative: false }, { negative: false }, { negative: false }],
    });
  });
  it("refuses invalid tables, unsupported sheet names and unknown label fields", () => {
    for (const value of [
      null,
      {},
      { ...table(), source: "history" },
      { ...table(), currency: "CLF" },
      { ...table(), rows: [{ kind: "record", id: "a", cells: [] }] },
    ])
      expect(() => prepareReportWorkbook(value, labels)).toThrow();
    for (const worksheet of [
      "",
      "x".repeat(32),
      "a/b",
      "a\\b",
      "[sheet]",
      "a:b",
      "a*b",
      "a?b",
      "'sheet",
      "sheet'",
      "_x0041_",
      "line\rbreak",
      "a\u0000b",
      "History",
      "history",
      "HISTORY",
    ])
      expect(() =>
        prepareReportWorkbook(table(), { ...labels, worksheet }),
      ).toThrow();
    expect(() =>
      prepareReportWorkbook(table(), { ...labels, extra: "value" }),
    ).toThrow();
    expect(
      prepareReportWorkbook(table(), { ...labels, worksheet: "A" }).worksheet,
    ).toBe("A");
    expect(
      prepareReportWorkbook(table(), { ...labels, worksheet: "A'B" }).worksheet,
    ).toBe("A'B");
  });
  it("accepts each mounted History worksheet label without using its reserved page title", () => {
    for (const text of [commonEn, commonEs]) {
      const worksheet = text.reportExportHistoryWorksheet;
      expect(
        prepareReportWorkbook(table(), { ...labels, worksheet }).worksheet,
      ).toBe(worksheet);
    }
  });
  it("validates headers, section labels and combined rich text before writing", () => {
    const input = table();
    input.columns[0]!.label = "x".repeat(32768);
    expect(() => prepareReportWorkbook(input, labels)).toThrow();
    const section = {
      kind: "section" as const,
      id: "s",
      label: "x".repeat(32768),
      income: 0,
      expense: 0,
      difference: 0,
    };
    input.columns = table().columns;
    input.rows = [section];
    expect(() => prepareReportWorkbook(input, labels)).toThrow();
    section.label = "Group";
    expect(() =>
      prepareReportWorkbook(input, {
        ...labels,
        income: "x".repeat(20000),
        expense: "x".repeat(20000),
      }),
    ).toThrow();
    expect(() =>
      prepareReportWorkbook(input, {
        ...labels,
        income: "_x000D_".repeat(4000),
      }),
    ).not.toThrow();
  });
  it("enforces actual worksheet dimensions without commercial row quotas", () => {
    expect(() => requireReportWorkbookSize(16384, 1048576)).not.toThrow();
    for (const [columns, rows] of [
      [0, 1],
      [1, 0],
      [16385, 1],
      [1, 1048577],
      [1.5, 1],
      [1, NaN],
      [Infinity, 1],
    ])
      expect(() => requireReportWorkbookSize(columns!, rows!)).toThrow();
    const input = table();
    input.rows = [];
    input.columns = Array.from({ length: 16385 }, (_, index) => ({
      id: String(index),
      label: "X",
      kind: "text",
    }));
    expect(() => prepareReportWorkbook(input, labels)).toThrow();
  });
});
describe("SpreadsheetML text preservation", () => {
  it.each([
    ["=1+1", "=1+1"],
    ["+1", "+1"],
    ["@SUM(1,2)", "@SUM(1,2)"],
    ["<tag>&'\"", "<tag>&'\""],
    [" Café 👛\t\n ", " Café 👛\t\n "],
    ["a\rb\r\nc", "a_x000D_b_x000D_\nc"],
    ["_x0041_", "_x005F_x0041_"],
    ["_x005F_x0041_", "_x005F_x005F_x0041_"],
    ["_x00af_", "_x005F_x00af_"],
    ["_x0041__x0042_", "_x005F_x0041__x005F_x0042_"],
    ["ordinary_under_score", "ordinary_under_score"],
    ["", ""],
  ])("preserves %j as typed text", (input, expected) =>
    expect(reportWorkbookText(input)).toBe(expected),
  );
  it("accepts only tab, LF and escaped CR among every C0 control", () => {
    for (let code = 0; code < 32; code++) {
      const value = String.fromCharCode(code);
      if ([9, 10, 13].includes(code))
        expect(reportWorkbookText(value)).toBe(code === 13 ? "_x000D_" : value);
      else expect(() => reportWorkbookText(value)).toThrow();
    }
  });
  it("refuses unsupported XML characters and workbook text limits without truncation", () => {
    for (const value of [
      "\u0000",
      "\u0008",
      "\u000b",
      "\u000c",
      "\u000e",
      "\u001f",
      "\u007f",
      "\ud800",
      "\udfff",
      "\ufffe",
      "\uffff",
      "x".repeat(32768),
      "\n".repeat(254),
    ])
      expect(() => reportWorkbookText(value)).toThrow();
    expect(reportWorkbookText("x".repeat(32767))).toHaveLength(32767);
    expect(reportWorkbookText("\n".repeat(253))).toHaveLength(253);
  });
});
