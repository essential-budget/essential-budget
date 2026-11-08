import { z } from "zod";
import {
  scheduleEditorInputSchema,
  scheduleEntitySchema,
  type ScheduleEditorInput,
  type ScheduleEntity,
} from "./flows.js";
import { dateOnlySchema, uuidSchema, DomainError } from "./primitives.js";
import { currencyToMinorUnits, formatCurrency } from "./money.js";
import { dateOnlyToNoonUtc, setDayOfMonth, addTime } from "./dates.js";

export const scheduleFormDraftSchema = z.strictObject({
  key: z.string().min(1),
  id: uuidSchema.nullable(),
  amountText: z.string(),
  kind: z.enum(["one-time", "weekly", "monthly"]),
  oneTimeDate: z.string(),
  startDate: z.string(),
  intervalText: z.string(),
  weekdays: z.array(z.number()),
  monthDays: z.array(z.number()),
  endDate: z.string().nullable(),
  startingPosition: z.number(),
});
export type ScheduleFormDraft = z.infer<typeof scheduleFormDraftSchema>;

/** Local row keys never become stored schedule identities. Today is supplied by the caller. */
export function initialScheduleForm(
  schedule: Readonly<ScheduleEntity> | null,
  today: string,
  currency: string,
  locale: string,
  key: string,
): ScheduleFormDraft {
  const day = dateOnlySchema.parse(today);
  const saved = schedule === null ? null : scheduleEntitySchema.parse(schedule);
  return scheduleFormDraftSchema.parse({
    key: saved?.id ?? key,
    id: saved?.id ?? null,
    amountText: formatCurrency(saved?.amount ?? 0, currency, locale),
    kind: saved?.kind ?? "one-time",
    oneTimeDate: saved?.oneTimeDate ?? day,
    startDate: saved?.startDate ?? "",
    intervalText: String(saved?.intervalEvery ?? 1),
    weekdays: [...(saved?.weekdays ?? [])],
    monthDays: [...(saved?.monthDays ?? [])],
    endDate: saved?.endDate ?? null,
    startingPosition: saved?.startingPosition ?? 1,
  });
}

export const scheduleFormIssueSchema = z.enum([
  "form",
  "amount",
  "startingPosition",
  "interval",
  "days",
  "oneTimeDate",
  "startDate",
  "startSelection",
  "endDate",
  "endRequired",
  "endOrder",
]);
export type ScheduleFormIssue = z.infer<typeof scheduleFormIssueSchema>;

/** One validator owns both field feedback and the complete normalized write input. */
export function scheduleFormValidation(
  input: ScheduleFormDraft,
  currency: string,
  locale: string,
  spansPeriod: boolean,
): { input: ScheduleEditorInput | null; issues: ScheduleFormIssue[] } {
  const parsed = scheduleFormDraftSchema.safeParse(input);
  if (!parsed.success) return { input: null, issues: ["form"] };
  const draft = parsed.data;
  const issues: ScheduleFormIssue[] = [];
  if (spansPeriod && draft.kind === "one-time" && draft.endDate === null)
    issues.push("endRequired");
  const common = {
    startingPosition: draft.startingPosition,
    endDate: draft.endDate,
  };
  const timing =
    draft.kind === "one-time"
      ? { ...common, kind: draft.kind, oneTimeDate: draft.oneTimeDate }
      : draft.kind === "weekly"
        ? {
            ...common,
            kind: draft.kind,
            startDate: draft.startDate,
            intervalEvery: Number(draft.intervalText),
            weekdays: [...draft.weekdays],
          }
        : {
            ...common,
            kind: draft.kind,
            startDate: draft.startDate,
            intervalEvery: Number(draft.intervalText),
            monthDays: [...draft.monthDays],
          };
  let amount: number | null = null;
  try {
    amount = currencyToMinorUnits(draft.amountText, currency, locale);
  } catch {
    // An unparseable amount remains null so the shared schema identifies its field.
  }
  const result = scheduleEditorInputSchema.safeParse({
    ...(draft.id === null ? {} : { id: draft.id }),
    amount,
    timing,
  });
  if (!result.success) {
    for (const issue of result.error.issues) {
      if (issue.path[0] === "amount") issues.push("amount");
      else {
        switch (issue.path[1]) {
          case "startingPosition":
            issues.push("startingPosition");
            break;
          case "intervalEvery":
            issues.push("interval");
            break;
          case "weekdays":
          case "monthDays":
            issues.push("days");
            break;
          case "oneTimeDate":
            issues.push("oneTimeDate");
            break;
          case "startDate":
            issues.push("startDate");
            break;
          case "endDate":
            issues.push("endDate");
            break;
          // The constructed identity/kind are already valid; the remaining
          // timing-object refinement is the shared end-before-start rejection.
          default:
            issues.push("endOrder");
        }
      }
    }
    return { input: null, issues: [...new Set(issues)] };
  }
  const normalized = result.data.timing;
  if (normalized.kind !== "one-time") {
    if (
      normalized.endDate !== null &&
      normalized.endDate <= normalized.startDate
    )
      issues.push("endOrder");
    const startsOnSelection =
      normalized.kind === "weekly"
        ? normalized.weekdays.includes(
            dateOnlyToNoonUtc(normalized.startDate).getUTCDay() + 1,
          )
        : normalized.monthDays.some(
            (day) =>
              setDayOfMonth(normalized.startDate, day) === normalized.startDate,
          );
    if (!startsOnSelection) issues.push("startSelection");
  }
  return { input: issues.length ? null : result.data, issues };
}

/** Produce only a complete normalized child definition; financial summaries remain server-owned. */
export function scheduleFormInput(
  input: ScheduleFormDraft,
  currency: string,
  locale: string,
  spansPeriod: boolean,
): ScheduleEditorInput | null {
  return scheduleFormValidation(input, currency, locale, spansPeriod).input;
}

/** Reuse form timing validation independently of unfinished amount entry. The neutral amount is never submitted. */
export function scheduleFormTiming(
  draft: ScheduleFormDraft,
  currency: string,
  locale: string,
  spansPeriod: boolean,
) {
  return (
    scheduleFormValidation(
      { ...draft, amountText: "0" },
      currency,
      locale,
      spansPeriod,
    ).input?.timing ?? null
  );
}

/** A new day selection starts on the next matching calendar date, including today. */
export function scheduleFormSelection(
  draft: ScheduleFormDraft,
  selection: unknown,
  today: string,
): ScheduleFormDraft {
  const parsed = scheduleFormDraftSchema.parse(draft);
  const day = dateOnlySchema.parse(today);
  if (parsed.kind === "one-time") throw new DomainError("invalid_schedule");
  const days = z
    .array(
      z
        .number()
        .int()
        .min(1)
        .max(parsed.kind === "weekly" ? 7 : 32),
    )
    .refine((values) => new Set(values).size === values.length)
    .parse(selection);
  const selected = {
    ...parsed,
    weekdays: parsed.kind === "weekly" ? days : [],
    monthDays: parsed.kind === "monthly" ? days : [],
  };
  if (days.length === 0) return { ...selected, startDate: "", endDate: null };
  const offset = Array.from({ length: 32 }, (_, index) => index).find(
    (index) => {
      const candidate = addTime(day, index, "day");
      return parsed.kind === "weekly"
        ? days.includes(dateOnlyToNoonUtc(candidate).getUTCDay() + 1)
        : days.some((value) => setDayOfMonth(candidate, value) === candidate);
    },
  )!;
  return { ...selected, startDate: addTime(day, offset, "day") };
}
