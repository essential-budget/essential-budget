import { scheduleFormInput, type ScheduleFormDraft } from "./schedule-form.js";
import { generateScheduleDueDates } from "./schedules.js";

/** Counts describe the draft only. Finite previews use the shared recurrence calculator. */
export function scheduleFormPreview(
  draft: ScheduleFormDraft,
  currency: string,
  locale: string,
  spansPeriod: boolean,
) {
  const schedule = scheduleFormInput(draft, currency, locale, spansPeriod);
  if (!schedule) return null;
  const { timing } = schedule;
  if (timing.kind === "one-time")
    return { ...schedule, count: 1, annual: false };
  if (timing.endDate === null)
    return {
      ...schedule,
      count: Math.round(
        ((timing.kind === "weekly" ? 52 : 12) / timing.intervalEvery) *
          (timing.kind === "weekly"
            ? timing.weekdays.length
            : timing.monthDays.length),
      ),
      annual: true,
    };
  try {
    return {
      ...schedule,
      count: generateScheduleDueDates(timing, timing.endDate).length,
      annual: false,
    };
  } catch {
    // A valid definition can exceed the calculator's bounded preview workload.
    return { ...schedule, count: null, annual: false };
  }
}
