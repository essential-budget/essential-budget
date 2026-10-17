import { useEffect, useState } from "react";
import { IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  preferencesSchema,
  type Preferences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useNavigation } from "./useNavigation.js";
import { StandardModalLayout } from "./StandardModalLayout.js";

export function PreferencesPage() {
  const { session, preferences } = useLocaleSession();
  const { t } = useTranslation();
  const { goBack } = useNavigation();
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Preferences>(preferences);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let current = true;
    setLoad("loading");
    void session.loadSettings().then(
      () => {
        if (current) setLoad("ready");
      },
      () => {
        if (current) setLoad("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [session, attempt]);
  return (
    <IonPage>
      <IonContent role="main">
        <div className="app-shell">
          <button type="button" onClick={goBack}>
            {t("back")}
          </button>
          {load === "loading" && <p role="status">{t("loading")}</p>}
          {load === "failed" && (
            <div role="alert">
              <p>{t("translation_load", { ns: "errors" })}</p>
              <button type="button" onClick={() => setAttempt(attempt + 1)}>
                {t("retry")}
              </button>
            </div>
          )}
          {load === "ready" && (
            <>
              <h1>{t("title", { ns: "settings" })}</h1>
              <p>{t("introduction", { ns: "settings" })}</p>
              <p>
                {t("sampleLabel", {
                  amount: NumberUtils.formatCurrency(
                    123456,
                    "USD",
                    preferences.formatLocale,
                  ),
                  date: DateUtils.formatDate(
                    "2026-10-17",
                    preferences.formatLocale,
                  ),
                })}
              </p>
              <button
                type="button"
                onClick={() => {
                  setDraft(preferences);
                  setSaved(false);
                  setEditing(true);
                }}
              >
                {t("edit", { ns: "settings" })}
              </button>
              {saved && <p role="status">{t("saved", { ns: "settings" })}</p>}
              <StandardModalLayout
                isOpen={editing}
                onClose={() => setEditing(false)}
                title={t("title", { ns: "settings" })}
                dirty={
                  draft.language !== preferences.language ||
                  draft.formatLocale !== preferences.formatLocale ||
                  draft.theme !== preferences.theme
                }
                onSave={async (signal) => {
                  await session.save(draft, signal);
                  if (!signal.aborted) setSaved(true);
                }}
              >
                <label>
                  {t("language", { ns: "settings" })}
                  <select
                    value={draft.language}
                    onChange={(event) =>
                      setDraft(
                        preferencesSchema.parse({
                          ...draft,
                          language: event.target.value,
                        }),
                      )
                    }
                  >
                    <option value="en">{t("english")}</option>
                    <option value="es">{t("spanish")}</option>
                  </select>
                </label>
                <label>
                  {t("formatLocale", { ns: "settings" })}
                  <select
                    value={draft.formatLocale}
                    onChange={(event) =>
                      setDraft(
                        preferencesSchema.parse({
                          ...draft,
                          formatLocale: event.target.value,
                        }),
                      )
                    }
                  >
                    <option value="en-US">
                      {t("enUS", { ns: "settings" })}
                    </option>
                    <option value="es-ES">
                      {t("esES", { ns: "settings" })}
                    </option>
                  </select>
                </label>
                <label>
                  {t("theme", { ns: "settings" })}
                  <select
                    value={draft.theme}
                    onChange={(event) =>
                      setDraft(
                        preferencesSchema.parse({
                          ...draft,
                          theme: event.target.value,
                        }),
                      )
                    }
                  >
                    <option value="system">
                      {t("system", { ns: "settings" })}
                    </option>
                    <option value="light">
                      {t("light", { ns: "settings" })}
                    </option>
                    <option value="dark">
                      {t("dark", { ns: "settings" })}
                    </option>
                  </select>
                </label>
              </StandardModalLayout>
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
}
