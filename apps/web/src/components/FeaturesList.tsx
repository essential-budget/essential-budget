import { Trans, useTranslation } from "react-i18next";
import { useLocaleSession } from "../LocaleProvider.js";
import "./FeaturesList.scss";

export function FeaturesList() {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  return (
    <ul className="features-list">
      <li className="features-list__item">
        <strong>{t("welcomePlan")}</strong>
        <p>{t("welcomePlanHelp")}</p>
      </li>
      <li className="features-list__item">
        <strong>{t("welcomeAdapt")}</strong>
        <p>{t("welcomeAdaptHelp")}</p>
      </li>
      <li className="features-list__item">
        <strong aria-label={t("welcomeRelax")}>
          {preferences.language === "en" ? (
            <span aria-hidden="true">
              <Trans
                i18nKey="welcomeRelaxGlyph"
                components={{
                  umbrella: <span className="features-list__umbrella" />,
                }}
              />
            </span>
          ) : (
            t("welcomeRelax")
          )}
        </strong>
        <p>{t("welcomeRelaxHelp")}</p>
      </li>
    </ul>
  );
}
