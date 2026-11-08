import { Decimal } from "decimal.js";
import { z } from "zod";
import {
  type DomainErrorCode,
  currencySchema,
  DomainError,
  minorUnitsSchema,
  safeInteger,
} from "./primitives.js";

export function validateCurrencyCode(currency: string): boolean {
  return currencySchema.safeParse(currency).success;
}
export function getDecimalPlaces(currency: string): number {
  if (!validateCurrencyCode(currency))
    throw new DomainError("unsupported_currency");
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits!;
}

/** Exact decimal text is the major-unit boundary; a binary float is never returned. */
export function currencyToMajorUnits(
  minorUnits: number,
  currency: string,
): string {
  const precision = getDecimalPlaces(currency);
  const Exact = Decimal.clone({ precision: 80 });
  return new Exact(minorUnitsSchema.parse(minorUnits))
    .div(new Exact(10).pow(precision))
    .toFixed(precision);
}
export function decimalToMinorUnits(value: string, currency: string): number {
  const precision = getDecimalPlaces(currency);
  if (value.length > 80 || !/^-?\d+(?:\.\d+)?$/.test(value))
    throw new DomainError("invalid_input");
  if ((value.split(".")[1] ?? "").length > precision)
    throw new DomainError("excess_precision");
  const Exact = Decimal.clone({ precision: 100 });
  const scaled = new Exact(value).times(new Exact(10).pow(precision));
  return safeInteger(BigInt(scaled.toFixed(0)));
}

function numberFormatter(locale: string): Intl.NumberFormat {
  z.string().min(1).parse(locale);
  return new Intl.NumberFormat(locale, { useGrouping: false });
}
function localDigits(value: string, locale: string): string {
  const formatter = numberFormatter(locale);
  return value.replace(/\d/g, (digit) => formatter.format(Number(digit)));
}

export function formatCurrency(
  minorUnits: number,
  currency: string,
  locale: string,
): string {
  const major = currencyToMajorUnits(minorUnits, currency);
  const [whole, fraction] = major.split(".");
  numberFormatter(locale);
  const integer = BigInt(whole!);
  const signedInteger = minorUnits < 0 && integer === 0n ? -0 : integer;
  return new Intl.NumberFormat(locale, { style: "currency", currency })
    .formatToParts(signedInteger)
    .map((part) =>
      part.type === "fraction" ? localDigits(fraction!, locale) : part.value,
    )
    .join("");
}

/** Accept local digits, exact grouping, and a single optional currency affix. */
export function extractNumericValue(
  value: string,
  currency: string,
  locale: string,
): string {
  getDecimalPlaces(currency);
  if (value.length > 160) throw new DomainError("invalid_input");
  const digits = numberFormatter(locale);
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  const parts = formatter.formatToParts(-123456789.12);
  let text = value.replace(/[\u061c\u200e\u200f]/g, "").trim();
  for (let digit = 0; digit < 10; digit++)
    text = text.replaceAll(digits.format(digit), String(digit));
  const minus = parts.find((part) => part.type === "minusSign")!.value;
  text = text.replaceAll(minus, "-");
  const symbol = parts.find((part) => part.type === "currency")!.value;
  const negative = text.startsWith("-");
  if (negative) text = text.slice(1).trim();
  if (text.startsWith(symbol)) text = text.slice(symbol.length).trim();
  else if (text.endsWith(symbol)) text = text.slice(0, -symbol.length).trim();
  const decimal = new Intl.NumberFormat(locale)
    .formatToParts(1.1)
    .find((part) => part.type === "decimal")!.value;
  const group = parts.find((part) => part.type === "group")!.value;
  const pieces = text.split(decimal);
  if (pieces.length > 2) throw new DomainError("invalid_input");
  const integer = pieces[0]!;
  const ungrouped = integer.replaceAll(group, "");
  const fraction = pieces[1];
  if (
    !/^\d+$/.test(ungrouped) ||
    (fraction !== undefined && !/^\d+$/.test(fraction))
  )
    throw new DomainError("invalid_input");
  if (integer.includes(group)) {
    let grouped = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
    }).format(BigInt(ungrouped));
    for (let digit = 0; digit < 10; digit++)
      grouped = grouped.replaceAll(digits.format(digit), String(digit));
    if (grouped !== integer) throw new DomainError("invalid_input");
  }
  return `${negative ? "-" : ""}${ungrouped}${fraction === undefined ? "" : "." + fraction}`;
}
export function currencyToMinorUnits(
  value: string,
  currency: string,
  locale: string,
): number {
  return decimalToMinorUnits(
    extractNumericValue(value, currency, locale),
    currency,
  );
}
export function validateCurrency(
  value: string,
  currency: string,
  locale: string,
): DomainErrorCode | null {
  try {
    currencyToMinorUnits(value, currency, locale);
    return null;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    return "invalid_input";
  }
}
export const NumberUtils = {
  validateCurrencyCode,
  getDecimalPlaces,
  currencyToMajorUnits,
  decimalToMinorUnits,
  formatCurrency,
  extractNumericValue,
  currencyToMinorUnits,
  validateCurrency,
};
