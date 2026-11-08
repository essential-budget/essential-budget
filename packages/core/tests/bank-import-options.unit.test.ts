import { describe, expect, it } from "vitest";
import {
  requireSavedBankImportOptions,
  savedBankImportOptionsSchema,
} from "../src/bank-import-options.js";
const csv = {
  version: 1,
  format: "csv",
  encoding: "utf-8",
  sourceLocale: "es-ES",
  delimiter: ";",
  skipRows: 2,
  header: true,
  columns: {
    postedDate: 0,
    description: 1,
    amount: { kind: "signed", column: 2, positive: "credit" },
    balance: 3,
    reference: 4,
    sourceId: 4,
  },
  dates: { kind: "numeric", order: "DMY", twoDigitYearStart: 1970 },
  numbers: {
    decimalSeparator: ",",
    groupSeparator: ".",
    parenthesesNegative: true,
    trailingMinusNegative: false,
    currencyNotation: true,
  },
};
describe("retained explicit bank file interpretation", () => {
  it("preserves exact selected choices, including independent reference and source identity roles", () => {
    expect(requireSavedBankImportOptions("file", "csv", csv)).toEqual(csv);
    const split = {
      ...csv,
      columns: {
        ...csv.columns,
        amount: { kind: "split", debit: 2, credit: 3 },
        balance: null,
      },
      dates: { kind: "iso" },
    };
    expect(requireSavedBankImportOptions("file", "csv", split)).toEqual(split);
    const text = {
      ...csv,
      dates: {
        kind: "textual",
        language: "es",
        order: "DMY",
        twoDigitYearStart: null,
      },
      numbers: { ...csv.numbers, groupSeparator: null },
    };
    expect(requireSavedBankImportOptions("file", "csv", text)).toEqual(text);
    for (const format of ["ofx", "qfx"]) {
      const options = {
        version: 1,
        format,
        encoding: "windows-1252",
        timeZone: "America/New_York",
      };
      expect(requireSavedBankImportOptions("file", format, options)).toEqual(
        options,
      );
    }
  });
  it("keeps unspecified choices empty without inferring a file interpretation", () => {
    for (const [kind, format] of [
      ["manual", null],
      ["simplefin", null],
      ["file", "csv"],
      ["file", "ofx"],
      ["file", "qfx"],
    ])
      expect(
        requireSavedBankImportOptions(kind, format, Object.freeze({})),
      ).toEqual({});
  });
  it("rejects mismatched source kinds and formats and never accepts hidden authority", () => {
    for (const [kind, format, options] of [
      ["unknown", null, {}],
      ["file", "unknown", {}],
      ["file", null, {}],
      ["manual", "csv", {}],
      ["manual", null, csv],
      ["file", "ofx", csv],
      ["file", "csv", null],
      ["file", "csv", { ...csv, actorId: "private" }],
      ["file", "csv", { ...csv, secret: "private" }],
      ["simplefin", null, { token: "private" }],
    ])
      expect(() =>
        requireSavedBankImportOptions(kind, format, options),
      ).toThrow("invalid_input");
  });
  it("refuses ambiguous financial columns and preserves the balance-versus-amount boundary", () => {
    for (const columns of [
      { ...csv.columns, description: 0 },
      { ...csv.columns, balance: 2 },
      {
        ...csv.columns,
        amount: { kind: "signed", column: 0, positive: "credit" },
      },
      {
        ...csv.columns,
        amount: { kind: "split", debit: 2, credit: 2 },
        balance: null,
      },
      {
        ...csv.columns,
        amount: { kind: "split", debit: 2, credit: 3 },
        balance: 3,
      },
      {
        ...csv.columns,
        amount: { kind: "signed", column: -1, positive: "credit" },
      },
      { ...csv.columns, postedDate: 1.5 },
      { ...csv.columns, sourceId: Number.MAX_SAFE_INTEGER + 1 },
    ])
      expect(
        savedBankImportOptionsSchema.safeParse({ ...csv, columns }).success,
      ).toBe(false);
  });
  it("refuses unsupported versions, incomplete conventions and unsafe structural counters", () => {
    for (const patch of [
      { version: 2 },
      { encoding: "auto" },
      { sourceLocale: "secret=private" },
      { delimiter: "::" },
      { skipRows: -1 },
      { skipRows: Number.MAX_SAFE_INTEGER + 1 },
      { header: "true" },
      { dates: { kind: "numeric", order: "DMY" } },
      { dates: { kind: "numeric", order: "DMY", twoDigitYearStart: 9901 } },
      { dates: { kind: "numeric", order: "MDY", twoDigitYearStart: 0 } },
      { dates: { kind: "iso", twoDigitYearStart: 1970 } },
      {
        dates: {
          kind: "textual",
          language: "unknown",
          order: "DMY",
          twoDigitYearStart: null,
        },
      },
      { numbers: { ...csv.numbers, groupSeparator: "," } },
      { numbers: { ...csv.numbers, decimalSeparator: ":" } },
    ])
      expect(
        savedBankImportOptionsSchema.safeParse({ ...csv, ...patch }).success,
      ).toBe(false);
    expect(
      savedBankImportOptionsSchema.safeParse({
        version: 1,
        format: "ofx",
        encoding: "utf-8",
        timeZone: "Unrecognized/Zone",
      }).success,
    ).toBe(false);
  });
});
