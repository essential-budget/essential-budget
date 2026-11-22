import { z } from "zod";
import { chartPeriodSchema } from "./chart-preferences.js";
import { reportDateFacts, reportEvents } from "./report-data.js";
import {
  getReportPeriodRange,
  reportPeriodInputSchema,
  type ReportPeriodInput,
} from "./report-periods.js";
import { dateOnlySchema, DomainError, safeInteger } from "./primitives.js";

const navigationInputSchema = z.strictObject({
  period: chartPeriodSchema,
  baseDate: dateOnlySchema,
  offset: z.number().int(),
  dataType: z.enum(["all", "expenses", "unresolved-expenses"]).default("all"),
  checkFutureData: z.boolean().default(true),
  previousMode: z.enum(["data", "current"]).default("data"),
});
const dateFactsSchema = reportPeriodInputSchema.pick({
  incomeDates: true,
  earliestEventDate: true,
});

/** Only derived adjacent ranges may be unavailable; malformed current inputs still fail. */
function adjacent(input: ReportPeriodInput, direction: -1 | 1) {
  try {
    return getReportPeriodRange({
      ...input,
      offset: safeInteger(BigInt(input.offset) + BigInt(direction)),
    });
  } catch (error) {
    if (
      error instanceof z.ZodError ||
      (error instanceof DomainError &&
        (error.code === "invalid_date" || error.code === "amount_overflow"))
    )
      return null;
    throw error;
  }
}

/** Candidate events may honor chart filters while explicit date facts retain full-budget anchors. */
export function reportNavigation(
  input: unknown,
  optionsInput: unknown,
  factsInput?: unknown,
) {
  const options = navigationInputSchema.parse(optionsInput);
  const events = reportEvents(input);
  const periodInput = {
    period: options.period,
    baseDate: options.baseDate,
    offset: options.offset,
    ...(factsInput === undefined
      ? reportDateFacts(input)
      : dateFactsSchema.parse(factsInput)),
  };
  // Resolve current input outside the adjacent boundary so errors never become empty navigation.
  const range = getReportPeriodRange(periodInput);
  const previous = adjacent(periodInput, -1);
  const next = adjacent(periodInput, 1);
  const canNavigatePrevious =
    previous !== null &&
    previous.start !== range.start &&
    (options.previousMode === "current"
      ? options.offset > 0
      : periodInput.earliestEventDate !== null &&
        previous.end >= periodInput.earliestEventDate);
  const canNavigateNext =
    next !== null &&
    next.start !== range.start &&
    events.some((event) => {
      if (
        event.status === "deleted" ||
        event.payOnDate < next.start ||
        (!options.checkFutureData && event.payOnDate > next.end)
      )
        return false;
      if (options.dataType === "all") return true;
      return (
        event.direction === "expense" &&
        (options.dataType === "expenses" || event.kind === "occurrence")
      );
    });
  return {
    range,
    previousRange: previous,
    nextRange: next,
    canNavigatePrevious,
    canNavigateNext,
  };
}
export type ReportNavigation = ReturnType<typeof reportNavigation>;

const balanceNavigationSchema = navigationInputSchema
  .pick({ period: true, baseDate: true, offset: true })
  .extend({
    offset: z.number().int().nonnegative(),
    forecastEnd: dateOnlySchema,
  });

/** Balance reports can navigate flat periods, bounded by actual forecast dates. */
export function reportBalanceNavigation(
  optionsInput: unknown,
  factsInput: unknown,
) {
  const { forecastEnd, ...options } =
    balanceNavigationSchema.parse(optionsInput);
  if (forecastEnd < options.baseDate) throw new DomainError("invalid_input");
  const navigation = reportNavigation(
    { openOccurrences: [], history: [] },
    { ...options, previousMode: "current" },
    factsInput,
  );
  return {
    ...navigation,
    canNavigateNext:
      navigation.nextRange !== null &&
      navigation.nextRange.start <= forecastEnd,
  };
}
