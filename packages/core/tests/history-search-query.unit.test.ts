import { describe, expect, it } from "vitest";
import {
  historySearchQuery,
  historySearchQuerySchema,
} from "../src/history-search-query.js";
import { formatDate } from "../src/dates.js";

const options = {
  currency: "USD",
  locale: "en-US",
  timeZone: "America/New_York",
};

describe("localized whole History search terms", () => {
  it.each([
    ["$1,234.56", "USD", "en-US", 123456],
    ["-75.00", "USD", "en-US", -7500],
    ["12.345,67 €", "EUR", "es-ES", 1234567],
    ["-12.345,67 €", "EUR", "es-ES", -1234567],
    ["1234,56 €", "EUR", "es-ES", 123456],
    ["¥1,234", "JPY", "en-US", 1234],
    ["BHD 1.234", "BHD", "en-US", 1234],
    ["١٢٣٫٤٥", "USD", "ar-EG", 12345],
    ["0", "USD", "en-US", 0],
    ["90071992547409.91", "USD", "en-US", Number.MAX_SAFE_INTEGER],
    ["-90071992547409.91", "USD", "en-US", -Number.MAX_SAFE_INTEGER],
  ])("recognizes %s exactly in %s/%s", (text, currency, locale, amount) => {
    expect(historySearchQuery(text, { ...options, currency, locale })).toEqual({
      kind: "money",
      text,
      amount,
    });
  });

  it.each([
    ["2026-11-08", "en-US", "2026-11-08"],
    ["11/8/2026", "en-US", "2026-11-08"],
    ["11/08/2026", "en-US", "2026-11-08"],
    ["03/04/2026", "en-US", "2026-03-04"],
    ["03/04/2026", "es-ES", "2026-04-03"],
    ["8/11/2026", "es-ES", "2026-11-08"],
    ["Nov 8, 2026", "en-US", "2026-11-08"],
    ["NOV 8, 2026", "en-US", "2026-11-08"],
    ["November 8, 2026", "en-US", "2026-11-08"],
    ["8 nov 2026", "es-ES", "2026-11-08"],
    ["8 de noviembre de 2026", "es-ES", "2026-11-08"],
    ["08.11.2026", "de-DE", "2026-11-08"],
    ["٨‏/١١‏/٢٠٢٦", "ar-EG", "2026-11-08"],
    ["2/29/2024", "en-US", "2024-02-29"],
    ["0001-01-01", "en-US", "0001-01-01"],
    ["9999-12-31", "es-ES", "9999-12-31"],
  ])("normalizes %s using only %s date order", (text, locale, date) => {
    expect(historySearchQuery(text, { ...options, locale })).toEqual({
      kind: "date",
      text,
      date,
      timeZone: options.timeZone,
    });
  });

  it.each(["en-US", "es-ES"])(
    "accepts every displayed month in %s",
    (locale) => {
      for (let month = 1; month <= 12; month++) {
        const date = `2026-${String(month).padStart(2, "0")}-08`;
        for (const style of ["medium", "long"] as const) {
          const text = formatDate(date, locale, style);
          expect(historySearchQuery(text, { ...options, locale })).toEqual({
            kind: "date",
            text,
            date,
            timeZone: options.timeZone,
          });
        }
      }
    },
  );

  it.each([
    '"grocery store" OR rent -refund',
    "  Abono OR alquiler -coche  ",
    "2026-11-08 rent",
    "USD 12 rent",
    "12%_\\literal",
    "11/8/26",
    "2/29/2025",
    "13/8/2026",
    "February 31, 2026",
    "0000-01-01",
    "12,34.56",
    "1.001",
    "90071992547409.92",
    "",
    "   ",
    "日用品",
  ])("retains arbitrary or invalid %s as raw text", (input) => {
    expect(historySearchQuery(input, options)).toEqual({
      kind: "text",
      text: input.trim(),
    });
  });

  it("retains a skipped local date for date-only matching and carries an explicit action timezone", () => {
    expect(
      historySearchQuery("2011-12-30", {
        ...options,
        timeZone: "Pacific/Apia",
      }),
    ).toEqual({
      kind: "date",
      text: "2011-12-30",
      date: "2011-12-30",
      timeZone: "Pacific/Apia",
    });
    expect(
      historySearchQuery("2026-03-08", {
        ...options,
        timeZone: "America/Los_Angeles",
      }),
    ).toMatchObject({ timeZone: "America/Los_Angeles" });
  });

  it("rejects malformed query/configuration and never hides invalid locale settings", () => {
    for (const input of [null, 12, "x\0", "\ud800", "x".repeat(4097)])
      expect(() => historySearchQuery(input, options)).toThrow();
    expect(historySearchQuery("x".repeat(4096), options)).toEqual({
      kind: "text",
      text: "x".repeat(4096),
    });
    for (const patch of [
      { locale: "bad_locale" },
      { locale: "" },
      { currency: "invalid" },
      { timeZone: "invalid" },
      { unexpected: true },
    ])
      expect(() =>
        historySearchQuery("text", { ...options, ...patch }),
      ).toThrow();
  });

  it("strictly validates each wire variant without losing query operators or safe values", () => {
    for (const input of [
      { kind: "text", text: ' "A B" OR C -D ' },
      { kind: "money", text: "0", amount: 0 },
      { kind: "date", text: "2026-11-08", date: "2026-11-08", timeZone: "UTC" },
    ])
      expect(historySearchQuerySchema.parse(input).text).toBe(
        input.text.trim(),
      );
    for (const input of [
      { kind: "text", text: "a", amount: 1 },
      { kind: "money", text: "", amount: 1 },
      { kind: "money", text: "1", amount: 0.1 },
      { kind: "money", text: "1", amount: Number.MAX_SAFE_INTEGER + 1 },
      { kind: "date", text: "", date: "2026-01-01", timeZone: "UTC" },
      { kind: "date", text: "day", date: "2026-02-29", timeZone: "UTC" },
      { kind: "date", text: "day", date: "2026-02-28", timeZone: "invalid" },
    ])
      expect(historySearchQuerySchema.safeParse(input).success).toBe(false);
  });
});
