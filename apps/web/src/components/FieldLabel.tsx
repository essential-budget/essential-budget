import { IonText } from "@ionic/react";
import { useState } from "react";
import { informationCircleOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { IconButton } from "./IconButton.js";
import { Icon } from "./Icon.js";
import "./FieldLabel.scss";

export function FieldLabel({
  label,
  required = false,
  stacked = false,
  info,
  icon,
}: {
  label: string;
  required?: boolean;
  stacked?: boolean;
  info?: string;
  icon?: string;
}) {
  const { t } = useTranslation();
  const [showInfo, setShowInfo] = useState(false);
  return (
    <div
      className={stacked ? "field-label field-label-stacked" : "field-label"}
    >
      <span>
        <span>
          {label}
          {required && (
            <>
              {" "}
              <IonText color="danger" aria-hidden="true">
                {t("requiredIndicator")}
              </IonText>
            </>
          )}
        </span>
        {icon && (
          <Icon
            ionIcon={icon}
            size="1rem"
            style={{ color: "var(--ion-color-medium)" }}
          />
        )}
      </span>
      {info && (
        <>
          <IconButton
            className="field-info-button"
            ionIcon={informationCircleOutline}
            ariaLabel={t("fieldMoreInformation", { field: label })}
            onClick={() => setShowInfo(true)}
          />
          {showInfo && (
            <StandardModalLayout
              isOpen
              title={label}
              onClose={() => setShowInfo(false)}
            >
              <p className="ion-padding field-info-content">{info}</p>
            </StandardModalLayout>
          )}
        </>
      )}
    </div>
  );
}
