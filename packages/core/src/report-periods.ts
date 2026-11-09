import { z } from "zod";
import { chartPeriodSchema } from "./chart-preferences.js";
import {
  addTime,
  dateRangeSchema,
  getDateRange,
  getDaysDifference,
  type DateRange,
} from "./dates.js";
import { dateOnlySchema, safeInteger } from "./primitives.js";

export const reportPeriodInputSchema = z.strictObject({
  period: chartPeriodSchema,
  baseDate: dateOnlySchema,
  offset: z.number().int(),
  incomeDates: z.array(dateOnlySchema),
  earliestEventDate: dateOnlySchema.nullable(),
});
export type ReportPeriodInput = z.infer<typeof reportPeriodInputSchema>;
const calendarPeriods = {
  daily: { period: "day", unit: "day", count: 1 },
  weekly: { period: "week", unit: "week", count: 1 },
  monthly: { period: "month", unit: "month", count: 1 },
  quarterly: { period: "quarter", unit: "month", count: 3 },
  yearly: { period: "year", unit: "year", count: 1 },
} as const;

/** Inclusive date-only bounds; callers supply current date and non-deleted income dates. */
export function getReportPeriodRange(input: unknown): DateRange {
  const data = reportPeriodInputSchema.parse(input);
  if (data.period !== "payperiod") {
    const calendar = calendarPeriods[data.period];
    const aligned = getDateRange(data.baseDate, calendar.period).start;
    return getDateRange(
      addTime(
        aligned,
        safeInteger(BigInt(data.offset) * BigInt(calendar.count)),
        calendar.unit,
      ),
      calendar.period,
    );
  }
  const dates = [...new Set(data.incomeDates)].toSorted();
  if (dates.length === 0) {
    const start = addTime(
      data.baseDate,
      safeInteger(BigInt(data.offset) * 30n),
      "day",
    );
    return { start, end: addTime(start, 29, "day") };
  }
  const first = dates[0]!;
  const lastIndex = dates.length - 1;
  const last = dates[lastIndex]!;
  const cadence =
    dates.length > 1
      ? Math.round(getDaysDifference(last, first) / lastIndex)
      : 30;
  const currentIndex =
    data.baseDate >= last
      ? lastIndex + Math.floor(getDaysDifference(data.baseDate, last) / cadence)
      : dates.findLastIndex((date) => date <= data.baseDate);
  const target = safeInteger(BigInt(currentIndex) + BigInt(data.offset));
  if (target < 0) {
    const earliest =
      data.earliestEventDate !== null && data.earliestEventDate < data.baseDate
        ? data.earliestEventDate
        : data.baseDate;
    return dateRangeSchema.parse({
      start: earliest < first ? earliest : addTime(first, -cadence, "day"),
      end: addTime(first, -1, "day"),
    });
  }
  if (target < lastIndex)
    return {
      start: dates[target]!,
      end: addTime(dates[target + 1]!, -1, "day"),
    };
  const start = addTime(
    last,
    safeInteger((BigInt(target) - BigInt(lastIndex)) * BigInt(cadence)),
    "day",
  );
  return { start, end: addTime(start, cadence - 1, "day") };
}
