import { IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import "./FieldLabel.scss";

export function FieldLabel({
  label,
  required = false,
}: {
  label: string;
  required?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="field-label">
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
