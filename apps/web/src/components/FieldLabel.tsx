import { IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import "./FieldLabel.scss";

export function FieldLabel({
  label,
  required = false,
  stacked = false,
}: {
  label: string;
  required?: boolean;
  stacked?: boolean;
}) {
  const { t } = useTranslation();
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
      </span>
    </div>
  );
}
