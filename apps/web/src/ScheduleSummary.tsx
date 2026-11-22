import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  scheduleFormPreview,
  type ScheduleFormDraft,
} from "@essential-budget/platform";

const weekdays = [
  "scheduleSun",
  "scheduleMon",
  "scheduleTue",
  "scheduleWed",
  "scheduleThu",
  "scheduleFri",
  "scheduleSat",
] as const;

export function ScheduleSummary({
  dateFormat = "medium",
  draft,
  currency,
  locale,
  spansPeriod,
  number,
}: {
  dateFormat?: DateStyle;
  draft: ScheduleFormDraft;
  currency: string;
  locale: string;
  spansPeriod: boolean;
  number: number;
}) {
  const { t } = useTranslation();
  const preview = useMemo(
    () => scheduleFormPreview(draft, currency, locale, spansPeriod),
    [draft, currency, locale, spansPeriod],
  );
  if (!preview) return t("scheduleLabel", { number });
  const { timing } = preview;
  const amount = NumberUtils.formatCurrency(preview.amount, currency, locale);
  if (timing.kind === "one-time")
    return t(spansPeriod ? "scheduleSummaryRange" : "scheduleSummaryOnce", {
      amount,
      start: DateUtils.formatDate(timing.oneTimeDate, locale, dateFormat),
      end:
        timing.endDate === null
          ? ""
          : DateUtils.formatDate(timing.endDate, locale, dateFormat),
    });
  const frequency =
    timing.kind === "weekly"
      ? timing.intervalEvery === 1
        ? t("scheduleWeekly")
        : timing.intervalEvery === 2
          ? t("scheduleBiweekly")
          : t("scheduleEveryWeeks", { count: timing.intervalEvery })
      : timing.intervalEvery === 1
        ? t("scheduleMonthly")
        : timing.intervalEvery === 3
          ? t("scheduleQuarterly")
          : timing.intervalEvery === 6
            ? t("scheduleSemiannual")
            : timing.intervalEvery === 12
              ? t("scheduleAnnual")
              : t("scheduleEveryMonths", { count: timing.intervalEvery });
  const days =
    timing.kind === "weekly"
      ? timing.weekdays.map((day) => t(weekdays[day - 1]!)).join(", ")
      : timing.monthDays
          .map((day) =>
            day === 32
              ? t("scheduleLast")
              : t("scheduleOrdinal", { count: day, ordinal: true }),
          )
          .join(", ");
  const dates =
    timing.endDate === null
      ? t("scheduleSummaryStarting", {
          start: DateUtils.formatDate(timing.startDate, locale, dateFormat),
        })
      : t("scheduleSummaryBounds", {
          start: DateUtils.formatDate(timing.startDate, locale, dateFormat),
          end: DateUtils.formatDate(timing.endDate, locale, dateFormat),
        });
  const events =
    preview.count === null
      ? t("scheduleCountUnavailable")
      : preview.annual
        ? t("scheduleCountAnnual", { count: preview.count })
        : t("scheduleCountTotal", { count: preview.count });
  return t("scheduleSummaryRecurring", {
    amount,
    frequency,
    days,
    dates,
    events,
  });
}
