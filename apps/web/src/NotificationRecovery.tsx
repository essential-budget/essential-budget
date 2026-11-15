import { useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type PersonalNotificationsSession,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import type { useNotificationActions } from "./useNotificationActions.js";

export function NotificationRecovery({
  owner,
  state,
  actions,
}: {
  owner: PersonalNotificationsSession;
  state: ReturnType<PersonalNotificationsSession["getSnapshot"]>;
  actions: ReturnType<typeof useNotificationActions>;
}) {
  const { t } = useTranslation(),
    [review, setReview] = useState<string | null>(null);
  const waiting =
    actions.busy ||
    state.pending.some((entry) => entry.status === "saving") ||
    state.bulk !== null;
  const conflict = state.conflicts.find(
    (entry) => entry.command.requestId === review,
  );
  return (
    <>
      {state.recoveryError && (
        <div role="alert">
          <p>{t("notificationsRecoveryError")}</p>
          <IonButton disabled={waiting} onClick={actions.recover}>
            {t("notificationsCheckSaved")}
          </IonButton>
        </div>
      )}
      {(state.refreshRequired || state.refreshError) && !state.refreshing && (
        <div role="alert">
          <p>{t("notificationsRefreshRequired")}</p>
          <IonButton disabled={waiting} onClick={() => void actions.refresh()}>
            {t("sharingRefresh")}
          </IonButton>
        </div>
      )}
      {(state.refreshError || actions.failure) && (
        <p role="alert">
          {t(errorTranslationKey(state.refreshError ?? actions.failure), {
            ns: "errors",
          })}
        </p>
      )}
      {state.pending.map((entry) => (
        <div className="notification-recovery" key={entry.command.requestId}>
          <p role="status">
            {t(
              entry.status === "saving"
                ? "notificationsReadPending"
                : "notificationsPending",
              { count: entry.command.targets.length },
            )}
          </p>
          {entry.retryError && (
            <p role="alert">
              {t(errorTranslationKey(entry.retryError), { ns: "errors" })}
            </p>
          )}
          {entry.status === "uncertain" && (
            <IonButton
              disabled={waiting}
              onClick={() => void actions.retry(entry.command.requestId)}
            >
              {t("notificationsRetryOriginal")}
            </IonButton>
          )}
        </div>
      ))}
      {state.conflicts.map((entry) => (
        <div className="notification-recovery" key={entry.command.requestId}>
          <p>{t("notificationsReadConflict")}</p>
          <IonButton
            disabled={waiting}
            onClick={() => setReview(entry.command.requestId)}
          >
            {t("conflictReview")}
          </IonButton>
        </div>
      ))}
      {actions.result && (
        <section
          className="notification-results"
          aria-label={t("notificationsResults")}
        >
          <h2>{t("notificationsResults")}</h2>
          <p>
            {t("notificationsResultCounts", {
              succeeded: actions.result.succeeded,
              failed: actions.result.failed,
              uncertain: actions.result.uncertain,
            })}
          </p>
          <ol>
            {actions.result.items.map((item) => (
              <li key={item.command.requestId}>
                <p>
                  {t("notificationsResultItem", {
                    count: item.command.targets.length,
                    status: t(
                      item.status === "committed"
                        ? "sharingCommitted"
                        : item.status === "uncertain"
                          ? "sharingUnknown"
                          : "sharingFailed",
                    ),
                  })}
                </p>
                {item.status !== "committed" && (
                  <p>{t(errorTranslationKey(item.error), { ns: "errors" })}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      <StandardModalLayout
        isOpen={Boolean(conflict)}
        onClose={() => setReview(null)}
        title={t("conflictReview")}
        className="notification-conflict-modal"
      >
        {conflict && (
          <>
            <p>
              {t("notificationsReadAction", {
                count: conflict.command.targets.length,
              })}
            </p>
            <p>{t("notificationsReadConflict")}</p>
            <IonButton
              onClick={() => {
                owner.dismissConflict(conflict.command.requestId);
                setReview(null);
              }}
            >
              {t("sharingDismissConflict")}
            </IonButton>
          </>
        )}
      </StandardModalLayout>
    </>
  );
}
