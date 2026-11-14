import { describe, expect, it } from "vitest";
import { reportTableSchema, type ReportTable } from "../src/report-table.js";
import { reportCsvRecords } from "../src/report-csv.js";
import { plannerReportTable } from "../src/planner-report-table.js";
import { historyReportTable } from "../src/history-report-table.js";
import { createPlannerView, filterPlannerRows } from "../src/planner-view.js";
import { defaultHistoryGridLayout } from "../src/grid-preferences.js";
import { commonEn, commonEs } from "../src/catalogs.js";
import {
  snapshot,
  history,
  payment,
  window,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const plannerLabels = {
  columns: {
    type: commonEn.categoryTypeField,
    category: commonEn.gridCategory,
    name: commonEn.flowName,
    account: commonEn.gridAccount,
    amount: commonEn.scheduleAmount,
    due: commonEn.plannerDue,
    status: commonEn.plannerPaid,
    automatic: commonEn.flowAutoPay,
  },
  directions: { income: "Income", expense: "Expense", transfer: "Transfer" },
  yes: "Yes",
  no: "No",
  paid: "Paid",
  group: () => "January 2026",
};
const historyLabels = {
  columns: {
    status: commonEn.historyAction,
    name: commonEn.gridFlow,
    category: commonEn.gridCategory,
    account: commonEn.gridAccount,
    amount: commonEn.historyAmount,
    due: commonEn.plannerDue,
    paid: commonEn.historyPaid,
    actionDate: commonEn.historyActionDate,
  },
  statuses: {
    resolved: commonEn.historyResolved,
    deleted: commonEn.historyDeleted,
  },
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
      { id: "date", label: "Date", kind: "date" },
    ],
    rows: [
      {
        kind: "section",
        id: "month",
        label: "January",
        income: 100,
        expense: -100,
        difference: 0,
      },
      {
        kind: "record",
        id: "a",
        cells: [
          { kind: "text", value: "Café" },
          { kind: "money", value: 0 },
          { kind: "date", value: "2026-01-01" },
        ],
      },
      {
        kind: "record",
        id: "b",
        cells: [
          { kind: "text", value: "" },
          { kind: "money", value: -123 },
          null,
        ],
      },
    ],
  };
}
function planner(view = createPlannerView(snapshot(), window, "month")) {
  return {
    budgetId: id(20),
    title: "Synthetic budget",
    currency: "USD",
    formatLocale: "en-US",
    preferences: {},
    view,
    labels: plannerLabels,
  };
}
function archived() {
  return {
    title: "History",
    currency: "USD",
    formatLocale: "en-US",
    timeZone: "America/New_York",
    layout: defaultHistoryGridLayout(false),
    rows: [history()],
    labels: historyLabels,
  };
}

describe("portable reporting table contract", () => {
  it("detaches validated tables and preserves explicit empty, missing and zero values", () => {
    const input = table();
    const result = reportTableSchema.parse(freeze(input));
    expect(result).toEqual(input);
    expect(result).not.toBe(input);
    expect(result.rows).not.toBe(input.rows);
    expect(reportTableSchema.parse({ ...input, rows: [] }).rows).toEqual([]);
  });
  it.each([
    { format: "backup" },
    { source: "other" },
    { title: "" },
    { currency: "INVALID" },
    { formatLocale: "!" },
    { dateFormat: "full" },
    { secret: "unexpected" },
    { columns: [] },
    { columns: [{ id: "name", label: "", kind: "text" }] },
    { columns: [{ id: "name", label: "Name", kind: "formula" }] },
  ])("rejects invalid document metadata %j", (patch) => {
    expect(reportTableSchema.safeParse({ ...table(), ...patch }).success).toBe(
      false,
    );
  });
  it("rejects duplicate column and row identities independently", () => {
    const input = table();
    expect(
      reportTableSchema.safeParse({
        ...input,
        columns: [input.columns[0], input.columns[0]],
      }).success,
    ).toBe(false);
    expect(
      reportTableSchema.safeParse({
        ...input,
        rows: [input.rows[1], input.rows[1]],
      }).success,
    ).toBe(false);
  });
  it.each(
    [
      [],
      [null],
      [null, null, null, null],
      [{ kind: "money", value: 0 }, null, null],
      [null, { kind: "money", value: 0.5 }, null],
      [null, { kind: "money", value: Number.MAX_SAFE_INTEGER + 1 }, null],
      [null, { kind: "money", value: Number.NaN }, null],
      [null, null, { kind: "date", value: "2026-02-30" }],
      [{ kind: "text", value: "safe", formula: "=1+1" }, null, null],
    ].map((cells) => ({ cells })),
  )("rejects nonrectangular, wrongly typed or unsafe cells %j", ({ cells }) => {
    expect(
      reportTableSchema.safeParse({
        ...table(),
        rows: [{ kind: "record", id: "x", cells }],
      }).success,
    ).toBe(false);
  });
  it("rejects History sections and inconsistent Planner summaries", () => {
    const input = table();
    expect(
      reportTableSchema.safeParse({ ...input, source: "history" }).success,
    ).toBe(false);
    expect(
      reportTableSchema.safeParse({
        ...input,
        rows: [{ ...input.rows[0], difference: 1 }],
      }).success,
    ).toBe(false);
    expect(
      reportTableSchema.safeParse({
        ...input,
        rows: [{ ...input.rows[0], income: -1 }],
      }).success,
    ).toBe(false);
    expect(
      reportTableSchema.safeParse({
        ...input,
        rows: [{ ...input.rows[0], expense: 1 }],
      }).success,
    ).toBe(false);
  });
});

describe("report CSV records", () => {
  it.each([
    ["short", "1/1/26"],
    ["medium", "Jan 1, 2026"],
    ["long", "January 1, 2026"],
  ] as const)(
    "renders captured %s dates without changing canonical values",
    (dateFormat, expected) => {
      const input = freeze({ ...table(), dateFormat });
      expect([...reportCsvRecords(input)][1]).toBe(
        `"Café",0.00,"${expected}"\r\n`,
      );
      expect(input.rows).toEqual(table().rows);
    },
  );
  it("preserves Unicode pairs and rejects unpaired surrogates in labels and values", () => {
    for (const value of ["\ud800", "\udfff", "x\ud800z", "\udc00\ud800"]) {
      const input = table();
      input.columns[0]!.label = value;
      expect(() => [...reportCsvRecords(input)]).toThrow("invalid_input");
      input.columns[0]!.label = "Name";
      input.rows = [
        {
          kind: "record",
          id: "x",
          cells: [{ kind: "text", value }, null, null],
        },
      ];
      expect(() => [...reportCsvRecords(input)]).toThrow("invalid_input");
    }
    const input = table();
    input.columns[0]!.label = "Café 👛 漢字";
    expect([...reportCsvRecords(input)][0]).toBe(
      '"Café 👛 漢字","Amount","Date"\r\n',
    );
  });
  it("keeps zero, signed decimals, dates and missing cells; skips spreadsheet group rows", () => {
    expect([...reportCsvRecords(freeze(table()))]).toEqual([
      '"Flow","Amount","Date"\r\n',
      '"Café",0.00,"Jan 1, 2026"\r\n',
      '"",-1.23,\r\n',
    ]);
  });
  it.each([
    ["JPY", Number.MAX_SAFE_INTEGER, "9007199254740991"],
    ["USD", Number.MAX_SAFE_INTEGER, "90071992547409.91"],
    ["KWD", -Number.MAX_SAFE_INTEGER, "-9007199254740.991"],
    ["JPY", 0, "0"],
    ["KWD", 0, "0.000"],
  ] as const)(
    "keeps every minor unit of %s %s",
    (currency, value, expected) => {
      const input = {
        ...table(),
        currency,
        columns: [{ id: "money", label: "Money", kind: "money" }],
        rows: [{ kind: "record", id: "x", cells: [{ kind: "money", value }] }],
      };
      expect([...reportCsvRecords(input)][1]).toBe(`${expected}\r\n`);
    },
  );
  it.each([
    "=1+1",
    "+1+1",
    "-1+1",
    "@SUM(1,2)",
    "＝1+1",
    "＋1+1",
    "－1+1",
    "＠SUM(1,2)",
    "\t=1+1",
    "\r=1+1",
    "\n=1+1",
    "  =1+1",
    "\u0000=1+1",
    "\u0085=1+1",
    "\uFEFF=1+1",
    "\tordinary",
  ])("protects formula-like text and untrusted column names %j", (value) => {
    const input = {
      ...table(),
      columns: [{ id: "text", label: value, kind: "text" }],
      rows: [{ kind: "record", id: "x", cells: [{ kind: "text", value }] }],
    };
    expect([...reportCsvRecords(input)]).toEqual([
      `"'${value}"\r\n`,
      `"'${value}"\r\n`,
    ]);
  });
  it("quotes embedded separators, both newline forms and quotes without creating cells", () => {
    const input = {
      ...table(),
      columns: [{ id: "text", label: "Name", kind: "text" }],
      rows: [
        {
          kind: "record",
          id: "x",
          cells: [{ kind: "text", value: 'line\rcell\nnext,";=1+1' }],
        },
      ],
    };
    expect([...reportCsvRecords(input)][1]).toBe(
      '"line\rcell\nnext,"";=1+1"\r\n',
    );
  });
  it("formats date-only values using the captured locale, independent of language", () => {
    expect(
      [...reportCsvRecords({ ...table(), formatLocale: "es-ES" })][1],
    ).toBe('"Café",0.00,"1 ene 2026"\r\n');
  });
  it("rejects the entire document before yielding even its header", () => {
    const records = reportCsvRecords({
      ...table(),
      rows: [{ kind: "record", id: "x", cells: [] }],
    });
    expect(() => records.next()).toThrow();
    expect([...reportCsvRecords({ ...table(), rows: [] })]).toEqual([
      '"Flow","Amount","Date"\r\n',
    ]);
  });
});

describe("Planner report preparation", () => {
  it("uses effective amounts, complete running balances and group totals after search", () => {
    const data = snapshot();
    data.openTransactions = [payment()];
    const view = createPlannerView(data, window, "month");
    const input = planner(view);
    input.view.rows = [...filterPlannerRows(view.rows, "2026-01-01", "en-US")];
    const output = plannerReportTable(freeze(input));
    expect(output.columns.map((column) => column.id)).toEqual([
      "type",
      "category",
      "name",
      "account",
      "amount",
      "due",
      "status",
      "automatic",
      `account:${id(20)}:${id(3)}`,
    ]);
    expect(output.rows).toEqual([
      {
        kind: "section",
        id: "header:month:2026-01-01",
        label: "January 2026",
        income: 0,
        expense: -200,
        difference: -200,
      },
      {
        kind: "record",
        id: `${id(2)}:1`,
        cells: [
          { kind: "text", value: "Expense" },
          { kind: "text", value: "Synthetic current" },
          { kind: "text", value: "Synthetic current" },
          { kind: "text", value: "Synthetic current" },
          { kind: "money", value: -100 },
          { kind: "text", value: "Jan 1, 2026" },
          null,
          { kind: "text", value: "No" },
          { kind: "money", value: 925 },
        ],
      },
    ]);
    expect(view.occurrences[0]!.amount).toBe(-75);
  });
  it("retains reordered visible fields and account identities while discarding foreign and historical columns", () => {
    const input = planner();
    const preferences = {
      version: 1,
      grid: {
        columns: [
          { kind: "account", budgetId: id(20), accountId: id(3) },
          { kind: "field", field: "name" },
          { kind: "field", field: "amount", hidden: true },
          { kind: "account", budgetId: id(21), accountId: id(3) },
          { kind: "account", budgetId: id(20), accountId: id(99) },
        ],
      },
    };
    const result = plannerReportTable({ ...input, preferences });
    expect(result.columns).toEqual([
      {
        id: `account:${id(20)}:${id(3)}`,
        label: "Synthetic current",
        kind: "money",
      },
      { id: "name", label: commonEn.flowName, kind: "text" },
    ]);
    expect(result.rows[1]).toMatchObject({
      cells: [
        { kind: "money", value: 900 },
        { kind: "text", value: "Synthetic current" },
      ],
    });
  });
  it("uses shared moved ranges, localized values, paid status and both transfer balances", () => {
    const input = planner();
    const row = input.view.occurrences[0]!;
    input.view.accounts.push(
      { id: id(5), name: "Second", balance: 200 },
      { id: id(6), name: "Unrelated", balance: 0 },
    );
    input.view.rows = [
      {
        ...row,
        moved: true,
        displayPayOn: "2/2–3/3/2026",
        autoPay: true,
        occurrence: {
          ...row.occurrence,
          direction: "transfer",
          transferToAccountId: id(5),
          status: "pending",
        },
        balances: [
          { id: id(3), name: "Synthetic current", balance: 900 },
          { id: id(5), name: "Second", balance: 300 },
          { id: id(6), name: "Unrelated", balance: 0 },
        ],
      },
    ];
    const labels = {
      ...plannerLabels,
      directions: {
        income: commonEs.categoryIncome,
        expense: commonEs.categoryExpense,
        transfer: commonEs.categoryTransfer,
      },
      yes: "Sí",
      paid: commonEs.plannerPaid,
    };
    const result = plannerReportTable({ ...input, labels });
    expect(result.rows[0]).toMatchObject({
      cells: [
        { kind: "text", value: "Transferencia" },
        { kind: "text", value: "Synthetic current" },
        { kind: "text", value: "Synthetic current" },
        { kind: "text", value: "Synthetic current" },
        { kind: "money", value: -100 },
        { kind: "text", value: "2/2–3/3/2026" },
        { kind: "text", value: "Pagado" },
        { kind: "text", value: "Sí" },
        { kind: "money", value: 900 },
        { kind: "money", value: 300 },
        null,
      ],
    });
  });
  it("rejects an all-hidden layout and duplicate row identity", () => {
    const input = planner();
    input.view.accounts = [];
    expect(() =>
      plannerReportTable({
        ...input,
        preferences: { version: 1, grid: { columns: [] } },
      }),
    ).toThrow();
    input.view.rows = [input.view.rows[1]!, input.view.rows[1]!];
    expect(() => plannerReportTable(input)).toThrow();
  });
});

describe("History report preparation", () => {
  it("captures the explicit style separately from canonical dates and preserves older omission", () => {
    const input = freeze(archived());
    const original = historyReportTable(input);
    expect(original).not.toHaveProperty("dateFormat");
    const selected = historyReportTable({ ...input, dateFormat: "long" });
    expect(selected).toEqual({ ...original, dateFormat: "long" });
    expect(selected.rows).toEqual(original.rows);
  });
  it("preserves recorded labels, signed amount, nullable paid date and explicit-zone action date", () => {
    const input = archived();
    input.rows[0]!.createdAt = "2026-03-08T04:30:00.000Z";
    input.rows[0]!.paidDate = null;
    input.rows[0]!.accountId = null;
    input.rows[0]!.categoryId = null;
    const result = historyReportTable(freeze(input));
    expect(result.rows).toEqual([
      {
        kind: "record",
        id: id(90),
        cells: [
          { kind: "text", value: "Resolved" },
          { kind: "text", value: "Synthetic frozen" },
          { kind: "text", value: "Synthetic original category" },
          { kind: "text", value: "Synthetic original account" },
          { kind: "money", value: -75 },
          { kind: "date", value: "2026-01-01" },
          null,
          { kind: "date", value: "2026-03-07" },
        ],
      },
    ]);
    expect(result.columns.map((column) => column.kind)).toEqual([
      "text",
      "text",
      "text",
      "text",
      "money",
      "date",
      "date",
      "date",
    ]);
  });
  it("preserves visible order and translated status without dropping zero amounts", () => {
    const input = archived();
    input.rows[0]!.status = "deleted";
    input.rows[0]!.amount = 0;
    input.layout.columns.reverse();
    input.layout.columns.find((column) => column.colId === "category")!.hide =
      true;
    const result = historyReportTable({
      ...input,
      labels: {
        ...historyLabels,
        statuses: {
          resolved: commonEs.historyResolved,
          deleted: commonEs.historyDeleted,
        },
      },
    });
    expect(result.columns.map((column) => column.id)).toEqual([
      "actionDate",
      "paid",
      "due",
      "amount",
      "account",
      "name",
      "status",
    ]);
    expect(result.rows[0]).toMatchObject({
      cells: [
        { kind: "date", value: "2026-01-01" },
        { kind: "date", value: "2026-01-01" },
        { kind: "date", value: "2026-01-01" },
        { kind: "money", value: 0 },
        { kind: "text", value: "Synthetic original account" },
        { kind: "text", value: "Synthetic frozen" },
        { kind: "text", value: "Eliminado" },
      ],
    });
  });
  it("rejects invalid history, dates, zones and layouts, including empty visible columns", () => {
    const input = archived();
    expect(() =>
      historyReportTable({ ...input, rows: [{ ...history(), amount: 0.1 }] }),
    ).toThrow();
    expect(() =>
      historyReportTable({ ...input, timeZone: "Invalid/Zone", rows: [] }),
    ).toThrow();
    expect(() => historyReportTable({ ...input, layout: {} })).toThrow();
    input.layout.columns.forEach((column) => {
      column.hide = true;
    });
    expect(() => historyReportTable(input)).toThrow();
  });
});
