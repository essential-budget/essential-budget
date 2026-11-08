import { IonIcon } from "@ionic/react";
import { checkmarkCircleOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import "./SetupEmptyState.scss";
export function AccountsEmptyState() {
  const { t } = useTranslation();
  return (
    <div className="setup-empty-state">
      <h2 className="setup-empty-state__title">{t("accountsEmptyTitle")}</h2>
      <p className="setup-empty-state__description">
        {t("accountsEmptyDescription")}
      </p>
      <div className="setup-empty-state__why">
        <IonIcon
          icon={checkmarkCircleOutline}
          className="setup-empty-state__why-icon"
          aria-hidden="true"
        />
        <p>{t("accountsEmptyWhy")}</p>
      </div>
      <div className="setup-empty-state__examples">
        <p className="setup-empty-state__examples-title">
          {t("setupExamples")}
        </p>
        <ul>
          <li>{t("accountExampleChecking")}</li>
          <li>{t("accountExampleSavings")}</li>
          <li>{t("accountExampleCash")}</li>
        </ul>
      </div>
    </div>
  );
}
