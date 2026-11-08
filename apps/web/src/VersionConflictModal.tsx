import type { ReactNode } from "react";
import { IonButton, IonIcon, IonText } from "@ionic/react";
import {
  alertCircleOutline,
  checkmarkOutline,
  refreshOutline,
} from "ionicons/icons";
import { Trans, useTranslation } from "react-i18next";
import { errorTranslationKey } from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import "./VersionConflictModal.scss";

export function VersionConflictModal({
  name,
  description,
  preview,
  serverName,
  busy,
  retryDisabled = false,
  error,
  onClose,
  onRefresh,
  onRetry,
  onUseServerVersion,
}: {
  name: string;
  description?: string;
  preview?: ReactNode;
  serverName: string | null;
  busy: boolean;
  retryDisabled?: boolean;
  error: unknown;
  onClose(): void;
  onRefresh(): void;
  onRetry(): void;
  onUseServerVersion(): void;
}) {
  const { t } = useTranslation();
  return (
    <StandardModalLayout
      isOpen
      title={t("updateConflict")}
      className="version-conflict-dialog"
      busy={busy}
      onClose={onClose}
    >
      <div className="version-conflict-modal ion-padding">
        <div className="version-conflict-modal__header">
          <IonIcon
            icon={alertCircleOutline}
            className="version-conflict-modal__icon"
          />
          <IonText>
            <h2 className="version-conflict-modal__title">
              {t("conflictChanged", { name })}
            </h2>
          </IonText>
        </div>
        <IonText color="medium">
          <p className="version-conflict-modal__description">
            {description ?? t("budgetChangedSinceOpen")}
          </p>
          <p className="version-conflict-modal__description">
            {t("conflictOverwrite")}
          </p>
        </IonText>
        {serverName !== null && (
          <div className="version-conflict-modal__preview">
            <IonText color="medium">
              <p className="version-conflict-modal__preview-label">
                {t("conflictServerVersion")}
              </p>
            </IonText>
            <div className="version-conflict-modal__preview-content">
              {preview ?? serverName}
            </div>
          </div>
        )}
        {error !== null && (
          <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
        )}
        {busy && <p role="status">{t("conflictWorking")}</p>}
        {(serverName === null || retryDisabled) && !busy && (
          <IonButton onClick={onRefresh}>{t("retry")}</IonButton>
        )}
        <div className="version-conflict-modal__actions">
          <IonButton
            expand="block"
            fill="outline"
            disabled={busy || serverName === null}
            onClick={onUseServerVersion}
          >
            <IonIcon slot="start" icon={checkmarkOutline} />
            {t("conflictUseServer")}
          </IonButton>
          <IonButton
            expand="block"
            color="primary"
            disabled={busy || serverName === null || retryDisabled}
            onClick={onRetry}
          >
            <IonIcon slot="start" icon={refreshOutline} />
            {t("conflictRetryChanges")}
          </IonButton>
        </div>
        <IonText color="medium">
          <p className="version-conflict-modal__hint">
            <Trans
              i18nKey="conflictUseServerHelp"
              components={{ action: <strong /> }}
            />
            <br />
            <Trans
              i18nKey="conflictRetryHelp"
              components={{ action: <strong /> }}
            />
          </p>
        </IonText>
      </div>
    </StandardModalLayout>
  );
}
