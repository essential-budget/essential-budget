import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  NumberUtils,
  currencySchema,
  decimalStringSchema,
  decimalToMinorUnits,
  formatCurrency,
  currencyToMajorUnits,
  currencyToMinorUnits,
  extractNumericValue,
  validateCurrency,
  getDecimalPlaces,
  minorUnitsSchema,
  nonnegativeMinorUnitsSchema,
  parseDatabaseInteger,
  sumMinorUnits,
  safeInteger,
  versionSchema,
  countSchema,
  positionSchema,
  generateSortValues,
  compareSortRanks,
} from "../src/index.js";

describe("safe currency boundaries", () => {
  it("uses supported codes, rejects invented codes and preserves JPY and three-decimal choices", () => {
    expect(NumberUtils.validateCurrencyCode("JPY")).toBe(true);
    for (const currency of ["usd", "ZZZ", "US", "", "USD "]) {
      expect(currencySchema.safeParse(currency).success).toBe(false);
      expect(() => getDecimalPlaces(currency)).toThrow("unsupported_currency");
    }
    expect(["JPY", "USD", "EUR", "KWD", "BHD"].map(getDecimalPlaces)).toEqual([
      0, 2, 2, 3, 3,
    ]);
  });
  it.each([
    ["1250", "JPY", 1250],
    ["-12.34", "USD", -1234],
    ["1.234", "KWD", 1234],
    ["0.009", "BHD", 9],
    ["90071992547409.91", "USD", Number.MAX_SAFE_INTEGER],
    ["-90071992547409.91", "USD", -Number.MAX_SAFE_INTEGER],
    ["0", "USD", 0],
  ])("converts exact %s %s", (value, currency, expected) => {
    expect(decimalToMinorUnits(value, currency)).toBe(expected);
  });
  it("rejects D106 fractional, excess-precision and unsafe boundaries without rounding", () => {
    for (const value of [0.25, NaN, Infinity, -Infinity, 9007199254740992]) {
      expect(minorUnitsSchema.safeParse(value).success).toBe(false);
      expect(() => currencyToMajorUnits(value, "USD")).toThrow();
      expect(() => sumMinorUnits([value])).toThrow();
    }
    for (const value of ["1e2", "", ".1", "1.", "1,00", "0".repeat(81)])
      expect(() => decimalToMinorUnits(value, "USD")).toThrow("invalid_input");
    expect(() => decimalToMinorUnits("1.0", "JPY")).toThrow("excess_precision");
    expect(() => decimalToMinorUnits("0.001", "USD")).toThrow(
      "excess_precision",
    );
    expect(() => decimalToMinorUnits("90071992547409.92", "USD")).toThrow(
      "amount_overflow",
    );
    expect(() => decimalToMinorUnits("-90071992547409.92", "USD")).toThrow(
      "amount_overflow",
    );
  });
  it.each([
    ["$1,234.56", "USD", "en-US", 123456],
    ["-0,01 €", "EUR", "es-ES", -1],
    ["1.234,56 €", "EUR", "de-DE", 123456],
    ["1 234,56 €", "EUR", "fr-FR", 123456],
    ["₹12,34,567.89", "INR", "hi-IN", 123456789],
    ["١٬٢٣٤٫٥٦", "USD", "ar-EG", 123456],
    ["-123", "JPY", "en-US", -123],
    ["0.005", "BHD", "en-US", 5],
  ])("parses selected locale input %s", (value, currency, locale, expected) => {
    expect(currencyToMinorUnits(value, currency, locale)).toBe(expected);
    expect(validateCurrency(value, currency, locale)).toBeNull();
  });
  it("rejects ambiguous separators, malformed grouping and unselected notation", () => {
    for (const value of [
      "",
      " ",
      "-",
      "1,23",
      "1,,000",
      "01,000",
      "1,234.5.6",
      "1 234.56",
      "$1$2",
      "€12",
      "(12)",
      "12-",
      "1e3",
      "1.",
      "1.x",
      "1.2,3",
      "-".repeat(161),
    ]) {
      expect(() => currencyToMinorUnits(value, "USD", "en-US")).toThrow(
        "invalid_input",
      );
    }
    expect(validateCurrency("1", "USD", "invalid_locale")).toBe(
      "invalid_input",
    );
    expect(validateCurrency("1", "ZZZ", "en-US")).toBe("unsupported_currency");
    expect(() => formatCurrency(1, "USD", "")).toThrow();
    expect(extractNumericValue(" -$1,234.50 ", "USD", "en-US")).toBe(
      "-1234.50",
    );
  });
  it("formats the full safe range without losing the last cent", () => {
    expect(formatCurrency(Number.MAX_SAFE_INTEGER, "USD", "en-US")).toBe(
      "$90,071,992,547,409.91",
    );
    expect(formatCurrency(-1, "USD", "en-US")).toBe("-$0.01");
    expect(formatCurrency(-123, "JPY", "en-US")).toBe("-¥123");
    expect(currencyToMajorUnits(123, "KWD")).toBe("0.123");
  });
  it("round-trips every runtime-supported currency with seeded safe integers", () => {
    for (const currency of Intl.supportedValuesOf("currency")) {
      fc.assert(
        fc.property(fc.maxSafeInteger(), (minor) => {
          expect(
            decimalToMinorUnits(
              currencyToMajorUnits(minor, currency),
              currency,
            ),
          ).toBe(minor);
          for (const locale of ["en-US", "es-ES", "ar-EG", "hi-IN"]) {
            expect(
              currencyToMinorUnits(
                formatCurrency(minor, currency, locale),
                currency,
                locale,
              ),
            ).toBe(minor);
          }
        }),
        {
          seed: 20261017,
          numRuns: 24,
          examples: [
            [Number.MAX_SAFE_INTEGER],
            [-Number.MAX_SAFE_INTEGER],
            [0],
            [1],
            [-1],
          ],
        },
      );
    }
  }, 60000);
});

describe("safe database and aggregate numbers", () => {
  it("parses integers exactly before Number conversion", () => {
    expect(parseDatabaseInteger("9007199254740991")).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(parseDatabaseInteger("-9007199254740991")).toBe(
      -Number.MAX_SAFE_INTEGER,
    );
    for (const value of ["01", "1.0", "1e3", " 1", "", "1".repeat(18)])
      expect(() => parseDatabaseInteger(value)).toThrow("invalid_input");
    expect(() => parseDatabaseInteger("9007199254740992")).toThrow(
      "amount_overflow",
    );
    expect(() => safeInteger(-9007199254740992n)).toThrow("amount_overflow");
    expect(sumMinorUnits([])).toBe(0);
    expect(sumMinorUnits([100, -25, -75])).toBe(0);
    expect(() => sumMinorUnits([Number.MAX_SAFE_INTEGER, 1])).toThrow(
      "amount_overflow",
    );
    expect(() => sumMinorUnits([-Number.MAX_SAFE_INTEGER, -1])).toThrow(
      "amount_overflow",
    );
    expect(nonnegativeMinorUnitsSchema.safeParse(-1).success).toBe(false);
    expect(countSchema.parse(0)).toBe(0);
    expect(positionSchema.safeParse(0).success).toBe(false);
    expect(versionSchema.parse(1)).toBe(1);
  });
  it("matches a bigint oracle for bounded aggregate inputs", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1000000000, max: 1000000000 }), {
          maxLength: 100,
        }),
        (values) => {
          expect(BigInt(sumMinorUnits(values))).toBe(
            values.reduce((total, value) => total + BigInt(value), 0n),
          );
        },
      ),
      { seed: 1313, numRuns: 200 },
    );
  });
});
describe("exact sort ranks", () => {
  it("produces distinct ordered ranks and uses exact comparisons", () => {
    expect(generateSortValues(3, "10", "20")).toEqual(["11", "12", "13"]);
    expect(generateSortValues(2, "0", "0.3")).toEqual(["0.1", "0.2"]);
    expect(compareSortRanks("10", "2")).toBe(1);
    expect(compareSortRanks("0.00000000000000001", "0.00000000000000002")).toBe(
      -1,
    );
    expect(compareSortRanks("2", "2")).toBe(0);
    expect(() => generateSortValues(0, "0", "1")).toThrow();
    expect(() => generateSortValues(2, "2", "2")).toThrow("invalid_input");
    expect(() =>
      generateSortValues(2, "0", "0." + "0".repeat(61) + "1"),
    ).toThrow("excess_precision");
    for (const value of ["-0", "1.0", "01", "1e2", "1."])
      expect(decimalStringSchema.safeParse(value).success).toBe(false);
  });
  it("keeps generated fractional ranks strictly inside the bounds", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), (count) => {
        const values = generateSortValues(count, "-0.1", "0.1");
        expect(new Set(values).size).toBe(count);
        for (let index = 0; index < values.length; index++) {
          expect(
            compareSortRanks(
              values[index]!,
              index === 0 ? "-0.1" : values[index - 1]!,
            ),
          ).toBe(1);
          expect(compareSortRanks(values[index]!, "0.1")).toBe(-1);
        }
      }),
      { seed: 1313 },
    );
  });
});
