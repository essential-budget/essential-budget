import { IonIcon } from "@ionic/react";
import { checkmarkCircleOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import "./SetupEmptyState.scss";
export function FlowsEmptyState() {
  const { t } = useTranslation();
  return (
    <div className="setup-empty-state">
      <h2 className="setup-empty-state__title">{t("flowsEmptyTitle")}</h2>
      <p className="setup-empty-state__description">
        {t("flowsEmptyDescription")}
      </p>
      <div className="setup-empty-state__why">
        <IonIcon
          icon={checkmarkCircleOutline}
          className="setup-empty-state__why-icon"
          aria-hidden="true"
        />
        <p>{t("flowsEmptyWhy")}</p>
      </div>
      <div className="setup-empty-state__examples">
        <p className="setup-empty-state__examples-title">
          {t("setupExamples")}
        </p>
        <ul>
          <li>{t("flowExampleRent")}</li>
          <li>{t("flowExamplePaycheck")}</li>
          <li>{t("flowExampleSubscription")}</li>
          <li>{t("flowExampleInsurance")}</li>
        </ul>
      </div>
    </div>
  );
}
