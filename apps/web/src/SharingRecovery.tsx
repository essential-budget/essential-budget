import { useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type PlatformError,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";

export function SharingRecovery({
  state,
  busy,
  refresh,
  recover,
  retry,
  dismiss,
  pending,
  conflicts,
}: {
  state: {
    refreshing: boolean;
    refreshRequired: boolean;
    recoveryError: boolean;
    error: PlatformError | null;
    refreshError: PlatformError | null;
  };
  busy: boolean;
  refresh(): void;
  recover(): void;
  retry(requestId: string): void;
  dismiss(requestId: string): void;
  pending: readonly {
    requestId: string;
    status: "saving" | "uncertain";
    description: string;
    retryError?: PlatformError;
  }[];
  conflicts: readonly {
    requestId: string;
    description: string;
    error: PlatformError;
  }[];
}) {
  const { t } = useTranslation();
  const [review, setReview] = useState<string | null>(null);
  const conflict = conflicts.find((entry) => entry.requestId === review);
  return (
    <>
      {state.refreshing && <p role="status">{t("loading")}</p>}
      {state.recoveryError && (
        <div role="alert">
          <p>{t("sharingRecoveryError")}</p>
          <IonButton disabled={busy} onClick={recover}>
            {t("sharingRecover")}
          </IonButton>
        </div>
      )}
      {(state.refreshRequired || state.refreshError) && (
        <div role="alert">
          <p>{t("sharingRefreshRequired")}</p>
          <IonButton disabled={busy || state.refreshing} onClick={refresh}>
            {t("sharingRefresh")}
          </IonButton>
        </div>
      )}
      {state.refreshError && (
        <p role="alert">
          {t(errorTranslationKey(state.refreshError), { ns: "errors" })}
        </p>
      )}
      {state.error && state.error.code !== "transport_outcome_unknown" && (
        <p role="alert">
          {t(errorTranslationKey(state.error), { ns: "errors" })}
        </p>
      )}
      {pending.map((entry) => (
        <div className="sharing-notice" role="status" key={entry.requestId}>
          <p>{entry.description}</p>
          <p>
            {t(
              entry.status === "saving" ? "sharingSaving" : "sharingUncertain",
            )}
          </p>
          {entry.retryError && (
            <p>{t(errorTranslationKey(entry.retryError), { ns: "errors" })}</p>
          )}
          {entry.status === "uncertain" && (
            <IonButton
              disabled={busy || state.recoveryError}
              onClick={() => retry(entry.requestId)}
            >
              {t("sharingRetryOriginal")}
            </IonButton>
          )}
        </div>
      ))}
      {conflicts.map((entry) => (
        <div className="sharing-notice" role="status" key={entry.requestId}>
          <p>{entry.description}</p>
          <IonButton onClick={() => setReview(entry.requestId)}>
            {t("sharingReviewConflict")}
          </IonButton>
        </div>
      ))}
      <StandardModalLayout
        isOpen={!!conflict}
        onClose={() => setReview(null)}
        title={t("sharingReviewConflict")}
        className="sharing-modal"
      >
        {conflict && (
          <>
            <p>{conflict.description}</p>
            <p>{t(errorTranslationKey(conflict.error), { ns: "errors" })}</p>
            <p>{t("sharingConflictHelp")}</p>
            <IonButton
              onClick={() => {
                dismiss(conflict.requestId);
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
