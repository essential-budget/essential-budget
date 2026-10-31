import { useEffect, useRef, useState } from "react";
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonToggle,
  IonRange,
} from "@ionic/react";
import {
  accessibilityOutline,
  languageOutline,
  moon,
  sunny,
  checkmarkOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  preferencesSchema,
  type Preferences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { AppHeader } from "./components/AppHeader.js";
import { Icon } from "./components/Icon.js";
import "./PreferencesPage.scss";
import "./components/Toggle.scss";
import "./components/SelectionModal.scss";

export function PreferencesPage() {
  const { session, preferences } = useLocaleSession();
  const { t } = useTranslation();
  const contentRef = useRef<HTMLIonContentElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<"language" | "formatLocale" | null>(
    null,
  );
  const [draft, setDraft] = useState<Preferences>(preferences);
  const [saved, setSaved] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [systemDark, setSystemDark] = useState(false);
  const [isMobilePhone, setIsMobilePhone] = useState(
    () => window.innerWidth <= 480,
  );
  useEffect(() => {
    const resize = () => setIsMobilePhone(window.innerWidth <= 480);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const appearance = () => setSystemDark(media.matches);
    appearance();
    window.addEventListener("resize", resize);
    media.addEventListener("change", appearance);
    return () => {
      window.removeEventListener("resize", resize);
      media.removeEventListener("change", appearance);
    };
  }, []);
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
      operation.current?.abort();
    };
  }, [session, attempt]);
  const save = async (value: unknown) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setSaved(false);
    setSaveFailed(false);
    try {
      await session.save(preferencesSchema.parse(value), controller.signal);
      if (!controller.signal.aborted) setSaved(true);
    } catch {
      if (!controller.signal.aborted) setSaveFailed(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
      if (operation.current === controller) operation.current = null;
    }
  };
  if (load !== "ready") {
    return (
      <IonPage>
        <AppHeader featureName={t("preferences")} />
        <IonContent role="main">
          {load === "loading" ? (
            <p role="status">{t("loading")}</p>
          ) : (
            <div role="alert">
              <p>{t("translation_load", { ns: "errors" })}</p>
              <IonButton onClick={() => setAttempt(attempt + 1)}>
                {t("retry")}
              </IonButton>
            </div>
          )}
        </IonContent>
      </IonPage>
    );
  }
  const isDark =
    preferences.theme === "dark" ||
    (preferences.theme === "system" && systemDark);
  const sections = [
    ...(!isMobilePhone
      ? [
          {
            id: "accessibility",
            label: t("accessibility", { ns: "settings" }),
            icon: accessibilityOutline,
          },
        ]
      : []),
    {
      id: "theme",
      label: t("themeVariant", { ns: "settings" }),
      icon: isDark ? moon : sunny,
    },
    {
      id: "language",
      label: t("language", { ns: "settings" }),
      icon: languageOutline,
    },
  ];
  const options =
    editing === "language"
      ? [
          { id: "en", label: t("english") },
          { id: "es", label: t("spanish") },
        ]
      : [
          { id: "en-US", label: t("enUS", { ns: "settings" }) },
          { id: "es-ES", label: t("esES", { ns: "settings" }) },
        ];
  return (
    <IonPage>
      <AppHeader featureName={t("preferences")} />
      <IonContent ref={contentRef} role="main">
        <div className="settings-layout">
          <nav className="settings-toc" aria-label={t("preferences")}>
            <ul>
              {sections.map((section) => (
                <li key={section.id}>
                  <button
                    type="button"
                    data-section-id={section.id}
                    onClick={() => {
                      const element = document.getElementById(section.id);
                      if (element)
                        void contentRef.current?.scrollToPoint(
                          0,
                          element.offsetTop - 16,
                          matchMedia("(prefers-reduced-motion: reduce)").matches
                            ? 0
                            : 300,
                        );
                    }}
                  >
                    <Icon ionIcon={section.icon} />
                    <span>{section.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="app-settings-page" aria-busy={pending}>
            {!isMobilePhone && (
              <IonCard id="accessibility">
                <IonCardHeader>
                  <IonCardTitle>
                    <div className="section-header">
                      <Icon ionIcon={accessibilityOutline} />
                      <span>{t("accessibility", { ns: "settings" })}</span>
                    </div>
                  </IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <p
                    style={{
                      color: "var(--ion-color-medium)",
                      marginBottom: "16px",
                    }}
                  >
                    {t("textSizeDescription", { ns: "settings" })}
                  </p>
                  <IonList lines="none">
                    <IonItem>
                      <IonLabel position="stacked">
                        {t("textSize", {
                          ns: "settings",
                          percent: Math.round(
                            (preferences.fontScale ?? 1) * 100,
                          ),
                        })}
                      </IonLabel>
                      <IonRange
                        min={0.75}
                        max={2}
                        step={0.05}
                        value={preferences.fontScale ?? 1}
                        ticks
                        snaps
                        disabled={pending}
                        aria-label={t("accessibility", { ns: "settings" })}
                        onIonChange={(event) => {
                          void save({
                            ...preferences,
                            fontScale: event.detail.value,
                          });
                        }}
                      />
                    </IonItem>
                  </IonList>
                </IonCardContent>
              </IonCard>
            )}
            <IonCard id="theme">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={isDark ? moon : sunny} />
                    <span>{t("themeVariant", { ns: "settings" })}</span>
                  </div>
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <p
                  style={{
                    color: "var(--ion-color-medium)",
                    marginBottom: "16px",
                  }}
                >
                  {t("themeDescription", { ns: "settings" })}
                </p>
                <IonList lines="none">
                  <IonItem lines="none">
                    <IonLabel>
                      <h3>
                        {t(isDark ? "darkMode" : "lightMode", {
                          ns: "settings",
                        })}
                      </h3>
                      <IonNote color="medium">
                        {t("switchVariant", { ns: "settings" })}
                      </IonNote>
                    </IonLabel>
                    <IonToggle
                      className="eb-toggle"
                      slot="end"
                      checked={isDark}
                      disabled={pending}
                      onIonChange={() => {
                        void save({
                          ...preferences,
                          theme: isDark ? "light" : "dark",
                        });
                      }}
                      aria-label={t(isDark ? "darkMode" : "lightMode", {
                        ns: "settings",
                      })}
                    />
                  </IonItem>
                </IonList>
                <IonButton
                  fill="clear"
                  disabled={pending || preferences.theme === "system"}
                  onClick={() => {
                    void save({ ...preferences, theme: "system" });
                  }}
                >
                  {t("followDevice", { ns: "settings" })}
                </IonButton>
              </IonCardContent>
            </IonCard>
            <IonCard id="language">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={languageOutline} />
                    <span>{t("language", { ns: "settings" })}</span>
                  </div>
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <p className="section-description">
                  {t("languageDescription", { ns: "settings" })}
                </p>
                <IonList lines="none">
                  <IonItem
                    button
                    detail
                    onClick={() => {
                      setDraft(preferences);
                      setEditing("language");
                    }}
                    disabled={pending}
                    aria-label={t("language", { ns: "settings" })}
                  >
                    <IonLabel>{t("language", { ns: "settings" })}</IonLabel>
                    <IonNote slot="end">
                      {t(preferences.language === "en" ? "english" : "spanish")}
                    </IonNote>
                  </IonItem>
                  <IonItem
                    button
                    detail
                    onClick={() => {
                      setDraft(preferences);
                      setEditing("formatLocale");
                    }}
                    disabled={pending}
                    aria-label={t("formatLocale", { ns: "settings" })}
                  >
                    <IonLabel>{t("formatLocale", { ns: "settings" })}</IonLabel>
                    <IonNote slot="end">
                      {preferences.formatLocale === "en-US" ||
                      preferences.formatLocale === "es-ES"
                        ? t(
                            preferences.formatLocale === "en-US"
                              ? "enUS"
                              : "esES",
                            { ns: "settings" },
                          )
                        : preferences.formatLocale}
                    </IonNote>
                  </IonItem>
                </IonList>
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
              </IonCardContent>
            </IonCard>
            {saved && <p role="status">{t("saved", { ns: "settings" })}</p>}
            {saveFailed && (
              <p role="alert">{t("preferences_save", { ns: "errors" })}</p>
            )}
          </div>
        </div>
      </IonContent>
      <StandardModalLayout
        isOpen={editing !== null}
        onClose={() => setEditing(null)}
        title={t(editing ?? "language", { ns: "settings" })}
        className="selection-modal"
        dirty={editing !== null && draft[editing] !== preferences[editing]}
        onSave={async (signal) => {
          await session.save(draft, signal);
          if (!signal.aborted) setSaved(true);
        }}
      >
        <div className="selection-modal-container">
          <IonList className="selection-modal-list">
            {options.map((option) => (
              <IonItem
                key={option.id}
                button
                detail={false}
                className={`selection-modal-item ${editing && draft[editing] === option.id ? "selection-modal-item-selected" : ""}`}
                onClick={() => {
                  if (editing)
                    setDraft(
                      preferencesSchema.parse({
                        ...draft,
                        [editing]: option.id,
                      }),
                    );
                }}
              >
                <IonLabel>
                  <h2>{option.label}</h2>
                </IonLabel>
                {editing && draft[editing] === option.id && (
                  <Icon
                    ionIcon={checkmarkOutline}
                    slot="end"
                    className="selection-modal-checkmark"
                  />
                )}
              </IonItem>
            ))}
          </IonList>
        </div>
      </StandardModalLayout>
    </IonPage>
  );
}
