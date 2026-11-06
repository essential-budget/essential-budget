import { z } from "zod";
import { dateOnlySchema } from "./primitives.js";
import { addTime } from "./dates.js";
const calendarValueSchema = z.union([
  dateOnlySchema,
  z.iso.datetime({ offset: true, local: true }),
]);

/** Calendar values keep their selected calendar day rather than converting time zones. */
export function datePickerSelection(
  value: unknown,
  browsingMonthYear: boolean,
): string | null {
  if (browsingMonthYear) return null;
  const parsed = calendarValueSchema.safeParse(value);
  if (!parsed.success) return null;
  const day = dateOnlySchema.safeParse(parsed.data.slice(0, 10));
  return day.success ? day.data : null;
}
/** Keep the retained five-year window while allowing an existing date to remain selectable. */
export function datePickerBounds(
  today: string,
  selected: string | null,
): { min: string; max: string } {
  const day = dateOnlySchema.parse(today);
  const year = Number(day.slice(0, 4));
  const min =
    year <= 5 ? "0001-01-01" : addTime(day.slice(0, 4) + "-01-01", -5, "year");
  const max = year > 9994 ? "9999-12-31" : addTime(day, 5, "year");
  const value = selected === null ? null : dateOnlySchema.parse(selected);
  return {
    min: value !== null && value < min ? value : min,
    max: value !== null && value > max ? value : max,
  };
}
