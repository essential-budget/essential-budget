import { UTCDate } from "@date-fns/utc";
import {
  addDays,
  addWeeks,
  addMonths,
  addYears,
  addHours,
  differenceInCalendarDays,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  format,
  parse,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  setDate,
  getDaysInMonth,
} from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { dateOnlySchema, DomainError, instantSchema } from "./primitives.js";

export const timeUnitSchema = z.enum(["day", "week", "month", "year"]);
export type TimeUnit = z.infer<typeof timeUnitSchema>;
export const periodSchema = z.enum(["day", "week", "month", "quarter", "year"]);
export type Period = z.infer<typeof periodSchema>;
export const dateRangeSchema = z
  .strictObject({ start: dateOnlySchema, end: dateOnlySchema })
  .refine((value) => value.start <= value.end);
export type DateRange = z.infer<typeof dateRangeSchema>;
export const dateStyleSchema = z.enum(["short", "medium", "long"]);
export type DateStyle = z.infer<typeof dateStyleSchema>;

export const timeZoneSchema = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });

/** Calendar math uses date-fns in UTC, independent of the host's local zone. */
export function dateOnlyToNoonUtc(value: string): UTCDate {
  return new UTCDate(`${dateOnlySchema.parse(value)}T12:00:00.000Z`);
}
function calendarResult(value: Date): string {
  if (!Number.isFinite(value.getTime())) throw new DomainError("invalid_date");
  return dateOnlySchema.parse(value.toISOString().slice(0, 10));
}
function validateTimezone(timezone: string): void {
  timeZoneSchema.parse(timezone);
}
export function toDateAtNoon(value: string, timezone: string): Date {
  const day = dateOnlySchema.parse(value);
  validateTimezone(timezone);
  const result = fromZonedTime(`${day}T12:00:00`, timezone);
  if (
    formatInTimeZone(result, timezone, "yyyy-MM-dd'T'HH:mm:ss") !==
    `${day}T12:00:00`
  )
    throw new DomainError("invalid_date");
  return result;
}
export function toDateOnlyString(instant: Date, timezone: string): string {
  validateTimezone(timezone);
  return dateOnlySchema.parse(
    formatInTimeZone(instant, timezone, "yyyy-MM-dd"),
  );
}
export function instantToDateOnly(instant: string, timezone: string): string {
  return toDateOnlyString(fromISO(instant), timezone);
}
export function toISO(value: Date): string {
  return instantSchema.parse(value.toISOString());
}
export function fromISO(value: string): Date {
  return new Date(instantSchema.parse(value));
}
export function addTime(value: string, amount: number, unit: TimeUnit): string {
  z.number().int().min(-10000000).max(10000000).parse(amount);
  const operations = {
    day: addDays,
    week: addWeeks,
    month: addMonths,
    year: addYears,
  };
  return calendarResult(
    operations[timeUnitSchema.parse(unit)](dateOnlyToNoonUtc(value), amount),
  );
}
export function addInstantHours(value: string, hours: number): string {
  z.number().int().min(-10000000).max(10000000).parse(hours);
  return toISO(addHours(fromISO(value), hours));
}
export function getDaysDifference(left: string, right: string): number {
  return differenceInCalendarDays(
    dateOnlyToNoonUtc(left),
    dateOnlyToNoonUtc(right),
  );
}
export function compare(left: string | null, right: string | null): number {
  if (left === null) return right === null ? 0 : -1;
  if (right === null) return 1;
  dateOnlySchema.parse(left);
  dateOnlySchema.parse(right);
  return left === right ? 0 : left < right ? -1 : 1;
}
export function isBetween(
  value: string,
  start: string,
  end: string,
  inclusive = true,
): boolean {
  dateRangeSchema.parse({ start, end });
  const lower = compare(value, start);
  const upper = compare(value, end);
  return inclusive ? lower >= 0 && upper <= 0 : lower > 0 && upper < 0;
}
export function getDateRange(value: string, period: Period): DateRange {
  periodSchema.parse(period);
  const date = dateOnlyToNoonUtc(value);
  const boundaries = {
    day: [date, date],
    week: [
      startOfWeek(date, { weekStartsOn: 0 }),
      endOfWeek(date, { weekStartsOn: 0 }),
    ],
    month: [startOfMonth(date), endOfMonth(date)],
    quarter: [startOfQuarter(date), endOfQuarter(date)],
    year: [startOfYear(date), endOfYear(date)],
  };
  const [start, end] = boundaries[period];
  return dateRangeSchema.parse({
    start: calendarResult(start!),
    end: calendarResult(end!),
  });
}
export function getLastDayOfMonthNumber(value: string): number {
  return getDaysInMonth(dateOnlyToNoonUtc(value));
}
export function getLastDayOfMonth(value: string): string {
  return getDateRange(value, "month").end;
}
export function isLastDayOfMonth(value: string): boolean {
  return dateOnlySchema.parse(value) === getLastDayOfMonth(value);
}
export function isLastDayIndicator(day: number): boolean {
  return day === 32;
}
export function setDayOfMonth(value: string, day: number): string {
  z.number().int().min(1).max(32).parse(day);
  return calendarResult(
    setDate(
      dateOnlyToNoonUtc(value),
      Math.min(day, getLastDayOfMonthNumber(value)),
    ),
  );
}
export function getStartOfDaySeconds(value: string, timezone: string): number {
  dateOnlySchema.parse(value);
  validateTimezone(timezone);
  const result = fromZonedTime(`${value}T00:00:00`, timezone);
  if (toDateOnlyString(result, timezone) !== value)
    throw new DomainError("invalid_date");
  return result.getTime() / 1000;
}
export function parseUserInput(
  value: string,
  pattern: "yyyy-MM-dd" | "MM/dd/yyyy" | "dd/MM/yyyy",
): string {
  z.enum(["yyyy-MM-dd", "MM/dd/yyyy", "dd/MM/yyyy"]).parse(pattern);
  const result = parse(value, pattern, dateOnlyToNoonUtc("2000-01-01"));
  if (!Number.isFinite(result.getTime()) || format(result, pattern) !== value)
    throw new DomainError("invalid_date");
  return calendarResult(result);
}
function formatter(locale: string, style: DateStyle): Intl.DateTimeFormat {
  z.string().min(1).parse(locale);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: style,
    timeZone: "UTC",
    calendar: "gregory",
  });
}
export function formatDate(
  value: string,
  locale: string,
  style: DateStyle = "medium",
): string {
  return formatter(locale, style).format(dateOnlyToNoonUtc(value));
}
export function formatDateSafe(
  value: unknown,
  fallback: string,
  locale: string,
  style: DateStyle = "medium",
): string {
  const result = dateOnlySchema.safeParse(value);
  return result.success ? formatDate(result.data, locale, style) : fallback;
}
export function formatWeekdayDate(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(dateOnlyToNoonUtc(value));
}
export function formatDateTime(
  value: string,
  locale: string,
  timezone: string,
  style: DateStyle = "medium",
): string {
  z.string().min(1).parse(locale);
  validateTimezone(timezone);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: style,
    timeStyle: "short",
    timeZone: timezone,
  }).format(fromISO(value));
}
export function formatDateRange(
  range: DateRange,
  locale: string,
  style: DateStyle = "medium",
): string {
  dateRangeSchema.parse(range);
  return `${formatDate(range.start, locale, style)} - ${formatDate(range.end, locale, style)}`;
}
export function formatCompactDateRange(
  range: DateRange,
  locale: string,
  style: DateStyle = "medium",
): string {
  dateRangeSchema.parse(range);
  return formatter(locale, style).formatRange(
    dateOnlyToNoonUtc(range.start),
    dateOnlyToNoonUtc(range.end),
  );
}
export function formatDateForSearch(
  value: string | null,
  locale: string,
): string {
  if (value === null) return "";
  return [
    dateOnlySchema.parse(value),
    formatDate(value, locale, "short"),
    formatDate(value, locale, "medium"),
    formatDate(value, locale, "long"),
  ].join(" ");
}
export function getGroupHeaderTitle(
  value: string,
  period: Period,
  locale: string,
  label: (period: Period, date: string) => string,
): string {
  return label(period, formatDate(getDateRange(value, period).start, locale));
}
export const DateUtils = {
  dateOnlyToNoonUtc,
  toDateAtNoon,
  toDateOnlyString,
  instantToDateOnly,
  toISO,
  fromISO,
  addTime,
  addInstantHours,
  getDaysDifference,
  compare,
  isBetween,
  getDateRange,
  getLastDayOfMonthNumber,
  getLastDayOfMonth,
  isLastDayOfMonth,
  isLastDayIndicator,
  setDayOfMonth,
  getStartOfDaySeconds,
  parseUserInput,
  formatDate,
  formatDateSafe,
  formatWeekdayDate,
  formatDateTime,
  formatDateRange,
  formatCompactDateRange,
  formatDateForSearch,
  getGroupHeaderTitle,
};
