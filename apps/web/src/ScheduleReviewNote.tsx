import { IonButton, IonNote } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  errorTranslationKey,
  platformErrorSchema,
  type FlowScheduleOverview,
  type ScheduleTimingImpact,
} from "@essential-budget/platform";
import "./ScheduleFields.scss";

/** The same current timing consequences appear inline and in explicit conflict review. */
export function ScheduleTimingSummary({
  dateFormat = "medium",
  impact,
  locale,
}: {
  dateFormat?: DateStyle;
  impact: ScheduleTimingImpact;
  locale: string;
}) {
  const { t } = useTranslation();
  const { change, affected } = impact;
  return (
    <IonNote
      className={`schedule-review-note${change.kind === "unchanged" ? "" : " schedule-timing-warning"}`}
      {...(change.kind === "unchanged" ? { color: "medium" as const } : {})}
    >
      {change.kind === "unchanged" ? (
        <span>{t("scheduleTimingUnchanged")}</span>
      ) : (
        <>
          {change.kind === "truncate" && (
            <p>
              {t("scheduleTimingTruncate", {
                date: DateUtils.formatDate(change.cutoff, locale, dateFormat),
              })}
            </p>
          )}
          <p>
            {t("scheduleTimingRemove", { count: affected.occurrenceChanges })}
          </p>
          <p>
            {t("scheduleTimingAffected", {
              history: affected.history,
              payments: affected.transactions,
              receipts: affected.linkedReceipts,
            })}
          </p>
          <p>
            {t("scheduleTimingClosed", {
              resolved: affected.resolvedOccurrences,
              deleted: affected.deletedOccurrences,
            })}
          </p>
          <p>{t("scheduleTimingPreserved")}</p>
        </>
      )}
    </IonNote>
  );
}

export function ScheduleReviewNote({
  dateFormat = "medium",
  scheduleId,
  overview,
  impact,
  pending,
  error,
  locale,
  onRetry,
  onReview,
}: {
  dateFormat?: DateStyle;
  scheduleId: string;
  overview: FlowScheduleOverview | null;
  impact: ScheduleTimingImpact | undefined;
  pending: boolean;
  error: unknown;
  locale: string;
  onRetry(): void;
  onReview?: () => void;
}) {
  const { t } = useTranslation();
  const failure = platformErrorSchema.safeParse(error);
  if (error)
    return (
      <IonNote className="schedule-review-note" color="danger">
        <span role="alert">
          {t(errorTranslationKey(error), { ns: "errors" })}
        </span>{" "}
        {failure.success &&
        failure.data.code === "version_conflict" &&
        onReview ? (
          <IonButton size="small" fill="clear" onClick={onReview}>
            {t("conflictReview")}
          </IonButton>
        ) : (
          <IonButton size="small" fill="clear" onClick={onRetry}>
            {t("retry")}
          </IonButton>
        )}
      </IonNote>
    );
  if (pending)
    return (
      <IonNote className="schedule-review-note" color="medium" role="status">
        {t("scheduleReviewLoading")}
      </IonNote>
    );
  if (impact)
    return (
      <ScheduleTimingSummary
        dateFormat={dateFormat}
        impact={impact}
        locale={locale}
      />
    );
  if (!overview) return null;
  const counts = overview.customizationCounts.find(
    (entry) => entry.scheduleId === scheduleId,
  );
  if (!counts)
    return (
      <IonNote className="schedule-review-note" color="danger" role="alert">
        {t("scheduleDeleteReadFailed")}
      </IonNote>
    );
  const schedule = overview.flow.schedules.find(
    (entry) => entry.id === scheduleId,
  )!;
  if (
    counts.count === 0 &&
    schedule.resolvedPositions.length === 0 &&
    schedule.deletedPositions.length === 0
  )
    return null;
  return (
    <IonNote className="schedule-review-note" color="medium">
      {counts.count > 0 && (
        <span>{t("scheduleCustomizations", { count: counts.count })} </span>
      )}
      {(schedule.resolvedPositions.length > 0 ||
        schedule.deletedPositions.length > 0) && (
        <span>
          {t("scheduleClosedCounts", {
            resolved: schedule.resolvedPositions.length,
            deleted: schedule.deletedPositions.length,
          })}
        </span>
      )}
    </IonNote>
  );
}
