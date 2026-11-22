import { z } from "zod";
import { chartPeriodSchema } from "./chart-preferences.js";
import {
  addTime,
  dateRangeSchema,
  getDateRange,
  getDaysDifference,
  type DateRange,
} from "./dates.js";
import { occurrenceProjectionSchema } from "./occurrence-projection.js";
import {
  dateOnlySchema,
  DomainError,
  safeInteger,
  sumMinorUnits,
} from "./primitives.js";

/** Preserve the original actionable occurrence or frozen archive beside report facts. */
export function reportEvents(input: unknown) {
  const projection = occurrenceProjectionSchema.parse(input);
  const events = [
    ...projection.openOccurrences.map((occurrence) => ({
      kind: "occurrence" as const,
      key: `${occurrence.scheduleId}:${occurrence.position}`,
      payOnDate: occurrence.payOnDate,
      direction: occurrence.direction,
      status: occurrence.status,
      amount: occurrence.effectiveAmount,
      occurrence,
    })),
    ...projection.history.map((history) => ({
      kind: "history" as const,
      key: `${history.scheduleId}:${history.position}`,
      payOnDate: history.payOnDate,
      direction: history.categorySnapshot.type,
      status: history.status,
      amount: history.amount,
      history,
    })),
  ];
  if (
    new Set(events.map((event) => event.key)).size !== events.length ||
    new Set(projection.history.map((row) => row.id)).size !==
      projection.history.length
  )
    throw new DomainError("duplicate_identity");
  return events.toSorted(
    (a, b) =>
      a.payOnDate.localeCompare(b.payOnDate, "en") ||
      a.key.localeCompare(b.key, "en"),
  );
}
export type ReportEvent = ReturnType<typeof reportEvents>[number];

/** Facts come from the complete supplied event set, before account/report filtering. */
export function reportDateFacts(input: unknown) {
  const active = reportEvents(input).filter(
    (event) => event.status !== "deleted",
  );
  return {
    incomeDates: [
      ...new Set(
        active
          .filter((event) => event.direction === "income")
          .map((event) => event.payOnDate),
      ),
    ],
    earliestEventDate: active[0]?.payOnDate ?? null,
  };
}

function totals(events: readonly ReportEvent[]) {
  const contributing = events.filter((event) => event.status !== "deleted");
  const income = sumMinorUnits(
    contributing
      .filter((event) => event.direction === "income")
      .map((event) => Math.abs(event.amount)),
  );
  const expense = sumMinorUnits(
    contributing
      .filter((event) => event.direction === "expense")
      .map((event) => Math.abs(event.amount)),
  );
  return {
    income,
    expense,
    net: sumMinorUnits([income, -expense]),
    eventCount: events.length,
  };
}

const calendars = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
} as const;
function binRanges(
  range: DateRange,
  period: z.infer<typeof chartPeriodSchema>,
  events: readonly ReportEvent[],
) {
  if (period === "payperiod") {
    const dates = [...new Set(events.map((event) => event.payOnDate))];
    if (dates.length <= 15)
      return dates.map((date) => ({
        start: date,
        end: date,
        weekNumber: null,
      }));
    const starts = [
      ...new Set(
        dates.map((date) =>
          addTime(
            range.start,
            Math.floor(getDaysDifference(date, range.start) / 7) * 7,
            "day",
          ),
        ),
      ),
    ];
    return starts.map((start) => ({
      start,
      end: addTime(
        start,
        Math.min(6, getDaysDifference(range.end, start)),
        "day",
      ),
      weekNumber: Math.floor(getDaysDifference(start, range.start) / 7) + 1,
    }));
  }
  const canonical = getDateRange(range.start, calendars[period]);
  if (canonical.start !== range.start || canonical.end !== range.end)
    throw new DomainError("invalid_input");
  const bins: (DateRange & { weekNumber: null })[] = [];
  let start = range.start;
  while (true) {
    const end =
      period === "yearly"
        ? getDateRange(start, "month").end
        : addTime(
            start,
            Math.min(
              period === "daily" || period === "weekly" ? 0 : 6,
              getDaysDifference(range.end, start),
            ),
            "day",
          );
    bins.push({ start, end, weekNumber: null });
    if (end === range.end) return bins;
    start = addTime(end, 1, "day");
  }
}

/** Integer minor-unit totals and retained calendar/pay-period binning. */
export function reportPeriodData(
  input: unknown,
  rangeInput: unknown,
  periodInput: unknown,
) {
  const range = dateRangeSchema.parse(rangeInput);
  const period = chartPeriodSchema.parse(periodInput);
  const events = reportEvents(input).filter(
    (event) => event.payOnDate >= range.start && event.payOnDate <= range.end,
  );
  let cursor = 0;
  const bins = binRanges(range, period, events).map((bin) => {
    const members: ReportEvent[] = [];
    while (cursor < events.length && events[cursor]!.payOnDate <= bin.end)
      members.push(events[cursor++]!);
    return { ...bin, ...totals(members), events: members };
  });
  return { range, period, ...totals(events), bins, events };
}
export type ReportPeriodData = ReturnType<typeof reportPeriodData>;

const upcomingOptionsSchema = z.strictObject({
  range: dateRangeSchema,
  today: dateOnlySchema,
  offset: z.number().int(),
});
/** Offset zero includes overdue open expenses; resolved/deleted history never becomes a bill. */
export function upcomingReportExpenses(input: unknown, optionsInput: unknown) {
  const { range, today, offset } = upcomingOptionsSchema.parse(optionsInput);
  const bills = reportEvents(input)
    .filter(
      (event): event is Extract<ReportEvent, { kind: "occurrence" }> =>
        event.kind === "occurrence" &&
        event.direction === "expense" &&
        ((offset === 0 && event.payOnDate < today) ||
          (event.payOnDate >= range.start && event.payOnDate <= range.end)),
    )
    .map((event) => {
      const daysUntil = getDaysDifference(event.payOnDate, today);
      const urgency: "overdue" | "critical" | "warning" | "normal" =
        daysUntil < 0
          ? "overdue"
          : daysUntil <= 3
            ? "critical"
            : daysUntil <= 7
              ? "warning"
              : "normal";
      return { ...event, amount: Math.abs(event.amount), daysUntil, urgency };
    });
  const totalAmount = sumMinorUnits(bills.map((bill) => bill.amount));
  const count = BigInt(bills.length);
  return {
    bills,
    totalAmount,
    criticalCount: bills.filter((bill) => bill.urgency === "critical").length,
    averageAmount:
      count === 0n
        ? 0
        : safeInteger((BigInt(totalAmount) + count / 2n) / count),
    largestAmount: bills.reduce(
      (largest, bill) => Math.max(largest, bill.amount),
      0,
    ),
  };
}
export type UpcomingReportExpenses = ReturnType<typeof upcomingReportExpenses>;
