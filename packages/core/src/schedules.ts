import { z } from "zod";
import {
  addDays,
  addHours,
  addMonths,
  addWeeks,
  differenceInCalendarMonths,
  differenceInCalendarWeeks,
  getDaysInMonth,
  setDate,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import {
  dateOnlySchema,
  DomainError,
  minorUnitsSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  safeInteger,
  sumMinorUnits,
  uuidSchema,
} from "./primitives.js";
import {
  addTime,
  dateOnlyToNoonUtc,
  dateRangeSchema,
  getDateRange,
  setDayOfMonth,
} from "./dates.js";

const maxMaterializedScheduleDates = 100000;

const positions = z
  .array(positionSchema)
  .refine((values) => new Set(values).size === values.length);
const weekdays = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((values) => new Set(values).size === values.length)
  .transform((values) => values.toSorted((a, b) => a - b));
const monthDays = z
  .array(z.number().int().min(1).max(32))
  .min(1)
  .max(32)
  .refine((values) => new Set(values).size === values.length)
  .transform((values) => values.toSorted((a, b) => a - b));
const common = {
  startingPosition: positionSchema,
  endDate: dateOnlySchema.nullable(),
};
const recurring = {
  ...common,
  startDate: dateOnlySchema,
  intervalEvery: z.number().int().min(1).max(10000),
};
export const oneTimeScheduleTimingSchema = z.strictObject({
  ...common,
  kind: z.literal("one-time"),
  oneTimeDate: dateOnlySchema,
});
export const weeklyScheduleTimingSchema = z.strictObject({
  ...recurring,
  kind: z.literal("weekly"),
  weekdays,
});
export const monthlyScheduleTimingSchema = z.strictObject({
  ...recurring,
  kind: z.literal("monthly"),
  monthDays,
});
export const scheduleTimingSchema = z
  .discriminatedUnion("kind", [
    oneTimeScheduleTimingSchema,
    weeklyScheduleTimingSchema,
    monthlyScheduleTimingSchema,
  ])
  .refine(
    (value) =>
      value.endDate === null ||
      value.endDate >=
        (value.kind === "one-time" ? value.oneTimeDate : value.startDate),
  );
export type ScheduleTiming = z.infer<typeof scheduleTimingSchema>;
export const scheduleSchema = z
  .strictObject({
    id: uuidSchema,
    amount: nonnegativeMinorUnitsSchema,
    timing: scheduleTimingSchema,
    resolvedPositions: positions,
    deletedPositions: positions,
  })
  .refine(
    (value) =>
      !value.resolvedPositions.some((position) =>
        value.deletedPositions.includes(position),
      ),
  );
export type Schedule = z.infer<typeof scheduleSchema>;

/** Shared period selection preserves clamped duplicates and partial first periods. */
function recurringCalendar(
  schedule: Exclude<ScheduleTiming, { kind: "one-time" }>,
) {
  const weekly = schedule.kind === "weekly";
  const start = dateOnlyToNoonUtc(schedule.startDate);
  const anchor = addHours(
    weekly ? startOfWeek(start, { weekStartsOn: 0 }) : startOfMonth(start),
    12,
  );
  const selected = weekly ? schedule.weekdays : schedule.monthDays;
  const dates = (period: typeof anchor) =>
    selected.map((day) =>
      weekly
        ? addDays(period, day - 1)
        : setDate(period, Math.min(day, getDaysInMonth(period))),
    );
  return { weekly, start, anchor, selected, dates };
}

/** Weekdays are 1=Sunday..7=Saturday; month day 32 is the last day. */
export function generateScheduleDueDates(
  input: ScheduleTiming,
  until: string,
): string[] {
  const schedule = scheduleTimingSchema.parse(input);
  dateOnlySchema.parse(until);
  if (schedule.kind === "one-time")
    return schedule.oneTimeDate <= until ? [schedule.oneTimeDate] : [];
  const end =
    schedule.endDate === null || schedule.endDate > until
      ? until
      : schedule.endDate;
  const { weekly, start, anchor, dates } = recurringCalendar(schedule);
  const endDate = dateOnlyToNoonUtc(end);
  let cursor = anchor;
  let firstPeriod = true;
  const result: string[] = [];
  while (cursor <= endDate) {
    const eligible = dates(cursor).filter((day) => day >= start);
    for (const day of eligible) {
      if (day <= endDate) result.push(day.toISOString().slice(0, 10));
      if (result.length > maxMaterializedScheduleDates)
        throw new DomainError("invalid_schedule");
    }
    // The first active period is the first with an eligible selection.
    const increment =
      firstPeriod && eligible.length === 0 ? 1 : schedule.intervalEvery;
    cursor = weekly
      ? addWeeks(cursor, increment)
      : addMonths(cursor, increment);
    firstPeriod = false;
  }
  return result;
}
export function lastPositionOnOrBefore(
  input: ScheduleTiming,
  cutoff: string,
): number {
  const schedule = scheduleTimingSchema.parse(input);
  dateOnlySchema.parse(cutoff);
  const count = countSchedulePositions(schedule, cutoff);
  return safeInteger(BigInt(schedule.startingPosition) + BigInt(count) - 1n);
}
/** Only the first and last active periods need inspection, even across centuries. */
function countSchedulePositions(
  schedule: ScheduleTiming,
  cutoff: string,
): number {
  if (schedule.kind === "one-time")
    return schedule.oneTimeDate <= cutoff ? 1 : 0;
  const end = dateOnlyToNoonUtc(
    schedule.endDate === null || schedule.endDate > cutoff
      ? cutoff
      : schedule.endDate,
  );
  const { weekly, start, anchor, selected, dates } =
    recurringCalendar(schedule);
  if (end < start) return 0;
  const first = dates(anchor).filter((day) => day >= start);
  const nextStep = first.length === 0 ? 1 : schedule.intervalEvery;
  const distance = weekly
    ? differenceInCalendarWeeks(end, anchor, { weekStartsOn: 0 })
    : differenceInCalendarMonths(end, anchor);
  if (distance < nextStep) return first.filter((day) => day <= end).length;
  const fullPeriods = Math.floor(
    (distance - nextStep) / schedule.intervalEvery,
  );
  const lastStep = nextStep + fullPeriods * schedule.intervalEvery;
  const last = weekly
    ? addWeeks(anchor, lastStep)
    : addMonths(anchor, lastStep);
  return (
    first.length +
    fullPeriods * selected.length +
    dates(last).filter((day) => day <= end).length
  );
}

/** Resolve one ordinal without generating every earlier occurrence. */
export function scheduleDueDateAtPosition(
  input: ScheduleTiming,
  position: number,
): string | null {
  const schedule = scheduleTimingSchema.parse(input);
  positionSchema.parse(position);
  const offset = BigInt(position) - BigInt(schedule.startingPosition);
  if (
    offset < 0n ||
    offset >= BigInt(countSchedulePositions(schedule, "9999-12-31"))
  )
    return null;
  if (schedule.kind === "one-time") return schedule.oneTimeDate;
  const { weekly, start, anchor, selected, dates } =
    recurringCalendar(schedule);
  const first = dates(anchor).filter((day) => day >= start);
  const index = Number(offset);
  if (index < first.length) return first[index]!.toISOString().slice(0, 10);
  const remaining = index - first.length;
  const step =
    (first.length === 0 ? 1 : schedule.intervalEvery) +
    Math.floor(remaining / selected.length) * schedule.intervalEvery;
  const period = weekly ? addWeeks(anchor, step) : addMonths(anchor, step);
  return dates(period)[remaining % selected.length]!.toISOString().slice(0, 10);
}

/** Every ordinal in inclusive date-only bounds, without generating preceding dates. */
export function schedulePositionsInRange(
  input: ScheduleTiming,
  rangeInput: unknown,
): number[] {
  const schedule = scheduleTimingSchema.parse(input);
  const range = dateRangeSchema.parse(rangeInput);
  const before =
    range.start === "0001-01-01"
      ? 0
      : countSchedulePositions(schedule, addTime(range.start, -1, "day"));
  const through = countSchedulePositions(schedule, range.end);
  const count = through - before;
  if (count > maxMaterializedScheduleDates)
    throw new DomainError("invalid_schedule");
  if (count > 0)
    safeInteger(BigInt(schedule.startingPosition) + BigInt(through) - 1n);
  return Array.from({ length: count }, (_, index) =>
    safeInteger(BigInt(schedule.startingPosition) + BigInt(before + index)),
  );
}

/** Every selected ordinal on this day, including distinct clamped monthly selections. */
export function schedulePositionsOnDate(
  input: ScheduleTiming,
  day: string,
): number[] {
  return schedulePositionsInRange(input, { start: day, end: day });
}
export function calculateEventDateRange(
  input: ScheduleTiming,
  dueDate: string,
): { start: string; end: string } {
  const schedule = scheduleTimingSchema.parse(input);
  dateOnlySchema.parse(dueDate);
  if (schedule.kind === "one-time")
    return { start: dueDate, end: schedule.endDate ?? dueDate };
  let next: string;
  if (schedule.kind === "weekly") {
    const weekday = dateOnlyToNoonUtc(dueDate).getUTCDay() + 1;
    const later = schedule.weekdays.find((day) => day > weekday);
    next = addTime(
      dueDate,
      later === undefined
        ? 7 * schedule.intervalEvery - weekday + schedule.weekdays[0]!
        : later - weekday,
      "day",
    );
  } else {
    const later = schedule.monthDays
      .map((day) => setDayOfMonth(dueDate, day))
      .find((day) => day > dueDate);
    next =
      later ??
      setDayOfMonth(
        addTime(
          getDateRange(dueDate, "month").start,
          schedule.intervalEvery,
          "month",
        ),
        schedule.monthDays[0]!,
      );
  }
  return { start: dueDate, end: addTime(next, -1, "day") };
}

export const scheduleTimingChangeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unchanged") }),
  z.strictObject({ kind: z.literal("reset") }),
  z.strictObject({
    kind: z.literal("truncate"),
    lastKeptPosition: z.number().int().nonnegative(),
    cutoff: dateOnlySchema,
  }),
]);
export type ScheduleTimingChange = z.infer<typeof scheduleTimingChangeSchema>;
export function classifyScheduleTimingChange(
  oldInput: ScheduleTiming,
  newInput: ScheduleTiming,
): ScheduleTimingChange {
  const oldSchedule = scheduleTimingSchema.parse(oldInput);
  const newSchedule = scheduleTimingSchema.parse(newInput);
  const {
    endDate: oldEnd,
    startingPosition: oldStart,
    ...oldCadence
  } = oldSchedule;
  const {
    endDate: newEnd,
    startingPosition: newStart,
    ...newCadence
  } = newSchedule;
  if (
    oldStart !== newStart ||
    JSON.stringify(oldCadence) !== JSON.stringify(newCadence)
  )
    return { kind: "reset" };
  if (
    oldEnd === newEnd ||
    newEnd === null ||
    (oldEnd !== null && newEnd > oldEnd)
  )
    return { kind: "unchanged" };
  if (oldSchedule.kind === "one-time") return { kind: "reset" };
  return {
    kind: "truncate",
    cutoff: newEnd,
    lastKeptPosition: lastPositionOnOrBefore(oldSchedule, newEnd),
  };
}
export function isPositionAffected(
  change: ScheduleTimingChange,
  position: number,
): boolean {
  positionSchema.parse(position);
  scheduleTimingChangeSchema.parse(change);
  if (change.kind === "unchanged") return false;
  return change.kind === "reset" || position > change.lastKeptPosition;
}
export const scheduleRecordSchema = z.strictObject({
  scheduleId: uuidSchema,
  position: positionSchema,
  transactionAmounts: z.array(minorUnitsSchema),
});
export type ScheduleRecord = z.infer<typeof scheduleRecordSchema>;
export function getChangesForSchedule(
  scheduleId: string,
  changes: readonly ScheduleRecord[],
): ScheduleRecord[] {
  uuidSchema.parse(scheduleId);
  return z
    .array(scheduleRecordSchema)
    .parse(changes)
    .filter((change) => change.scheduleId === scheduleId);
}
export function canDeleteScheduleWithoutWarning(
  scheduleId: string,
  changes: readonly ScheduleRecord[],
): boolean {
  return getChangesForSchedule(scheduleId, changes).length === 0;
}
export function analyzeScheduleChange(
  oldSchedule: Schedule,
  newTiming: ScheduleTiming,
  changes: readonly ScheduleRecord[],
) {
  const previous = scheduleSchema.parse(oldSchedule);
  const timing = classifyScheduleTimingChange(previous.timing, newTiming);
  const affects = (position: number) => isPositionAffected(timing, position);
  const affectedChanges = getChangesForSchedule(previous.id, changes).filter(
    (change) => affects(change.position),
  );
  const affectedResolved = previous.resolvedPositions.filter(affects);
  const affectedDeleted = previous.deletedPositions.filter(affects);
  const transactions = affectedChanges.flatMap(
    (change) => change.transactionAmounts,
  );
  return {
    timing,
    affectedChanges,
    affectedResolved,
    affectedDeleted,
    keptResolved: previous.resolvedPositions.filter(
      (position) => !affects(position),
    ),
    keptDeleted: previous.deletedPositions.filter(
      (position) => !affects(position),
    ),
    requiresClearing:
      affectedChanges.length +
        affectedResolved.length +
        affectedDeleted.length >
      0,
    transactionCount: transactions.length,
    transactionTotal: sumMinorUnits(
      transactions.map((amount) => Math.abs(amount)),
    ),
  };
}

export type ScheduleLabels = {
  oneTime: (date: string) => string;
  weekly: (every: number, days: readonly number[]) => string;
  monthly: (every: number, days: readonly number[]) => string;
};
export function formatSchedulePattern(
  input: ScheduleTiming,
  labels: ScheduleLabels,
): string {
  const schedule = scheduleTimingSchema.parse(input);
  if (schedule.kind === "one-time") return labels.oneTime(schedule.oneTimeDate);
  if (schedule.kind === "weekly")
    return labels.weekly(schedule.intervalEvery, schedule.weekdays);
  return labels.monthly(schedule.intervalEvery, schedule.monthDays);
}
