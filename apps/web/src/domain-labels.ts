import type { TFunction } from "i18next";
import type {} from "./i18next.js";
import {
  DateUtils,
  type DateStyle,
  formatSchedulePattern,
  plannerGroupingSchema,
  type PlannerGrouping,
  type ScheduleTiming,
} from "@essential-budget/platform";

/** Supply a translator fixed to the session language; formatting locale stays independent. */
export function scheduleLabel(
  schedule: ScheduleTiming,
  t: TFunction<"common">,
  language: string,
  formatLocale: string,
  dateFormat: DateStyle = "medium",
): string {
  const list = new Intl.ListFormat(language, { type: "conjunction" });
  const weekday = new Intl.DateTimeFormat(language, {
    weekday: "long",
    timeZone: "UTC",
  });
  return formatSchedulePattern(schedule, {
    oneTime: (date) =>
      t("oneTime", {
        date: DateUtils.formatDate(date, formatLocale, dateFormat),
      }),
    weekly: (count, days) =>
      t("weekly", {
        count,
        days: list.format(
          days.map((day) =>
            weekday.format(
              DateUtils.dateOnlyToNoonUtc(
                DateUtils.addTime("2000-01-03", day - 1, "day"),
              ),
            ),
          ),
        ),
      }),
    monthly: (count, days) =>
      t("monthly", {
        count,
        days: list.format(
          days.map((day) =>
            day === 32
              ? t("lastDay")
              : new Intl.NumberFormat(formatLocale).format(day),
          ),
        ),
      }),
  });
}

export function plannerHeaderLabel(
  grouping: PlannerGrouping,
  start: string,
  t: TFunction<"common">,
  formatLocale: string,
  dateFormat: DateStyle = "medium",
): string {
  return t(`group_${plannerGroupingSchema.parse(grouping)}`, {
    date: DateUtils.formatDate(start, formatLocale, dateFormat),
  });
}
