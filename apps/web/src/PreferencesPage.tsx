import { useEffect, useRef, useState } from "react";
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonIcon,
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
  notificationsOutline,
  banOutline,
  chatbubbleEllipsesOutline,
  languageOutline,
  calendarOutline,
  timeOutline,
  caretDownSharp,
  moon,
  sunny,
  checkmarkOutline,
} from "ionicons/icons";
import { Landmark, Trash, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  dateStyleSchema,
  NumberUtils,
  preferencesSchema,
  type Preferences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useBrowserSession } from "./BrowserSessionProvider.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { AppHeader } from "./components/AppHeader.js";
import { Icon } from "./components/Icon.js";
import { TimezoneSettingsMount } from "./TimezoneSettingsCard.js";
import { DeferredSettingsCard } from "./DeferredSettingsCard.js";
import { InvitationBlockSettings } from "./InvitationBlockSettings.js";
import { DevicePreferencesResetCard } from "./DevicePreferencesResetCard.js";
import "./PreferencesPage.scss";
import "./components/Toggle.scss";
import "./components/SelectionModal.scss";

export function PreferencesPage() {
  const { session, preferences } = useLocaleSession();
  const browser = useBrowserSession();
  const { t } = useTranslation();
  const contentRef = useRef<HTMLIonContentElement>(null);
  const dateFormatItem = useRef<HTMLIonItemElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [load, setLoad] = useState<{
    i18n: typeof session.i18n;
    status: "loading" | "ready" | "failed";
  }>({ i18n: session.i18n, status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<
    "language" | "formatLocale" | "dateFormat" | null
  >(null);
  const [draft, setDraft] = useState<Preferences>(preferences);
  const [saved, setSaved] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [systemDark, setSystemDark] = useState(false);
  const [isMobilePhone, setIsMobilePhone] = useState(
    () => window.innerWidth <= 480,
  );
  const edit = (
    field: NonNullable<typeof editing>,
    item: HTMLIonItemElement,
  ) => {
    // Pointer activation must give the shared modal a native return target.
    item.shadowRoot?.querySelector("button")?.focus();
    setDraft(preferences);
    setEditing(field);
  };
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
    const i18n = session.i18n;
    setLoad({ i18n, status: "loading" });
    void session.loadSettings().then(
      () => {
        if (current) setLoad({ i18n, status: "ready" });
      },
      () => {
        if (current) setLoad({ i18n, status: "failed" });
      },
    );
    return () => {
      current = false;
      operation.current?.abort();
    };
  }, [session.i18n, session.loadSettings, attempt]);
  useEffect(() => {
    const element = dateFormatItem.current;
    if (!element) return;
    let current = true;
    let observer: MutationObserver | undefined;
    void customElements.whenDefined(element.localName).then(() => {
      if (!current || !element.shadowRoot) return;
      const root = element.shadowRoot;
      const describe = () => {
        const control = root.querySelector("button");
        if (!control) return;
        control.setAttribute("aria-label", t("dateFormat", { ns: "settings" }));
        control.setAttribute("aria-haspopup", "dialog");
        // The native button cannot resolve description IDs outside its shadow root.
        control.setAttribute(
          "aria-description",
          element
            .querySelector(".date-format-choice > span")!
            .textContent!.trim(),
        );
      };
      observer = new MutationObserver(describe);
      observer.observe(root, { childList: true, subtree: true });
      describe();
    });
    return () => {
      current = false;
      observer?.disconnect();
    };
  }, [
    load,
    session,
    t,
    browser?.localeReady,
    preferences.dateFormat,
    preferences.formatLocale,
  ]);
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
  const status =
    load.i18n === session.i18n && (!browser || browser.localeReady)
      ? load.status
      : "loading";
  if (status !== "ready") {
    return (
      <IonPage>
        <AppHeader featureName={t("preferences")} />
        <IonContent role="main">
          {status === "loading" ? (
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
  const sections: {
    id: string;
    label: string;
    icon?: string;
    glyph?: LucideIcon;
  }[] = [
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
      id: "timezone",
      label: t("timezone", { ns: "settings" }),
      icon: timeOutline,
    },
    {
      id: "notifications",
      label: t("notifications", { ns: "settings" }),
      icon: notificationsOutline,
    },
    {
      id: "date-format",
      label: t("dateFormat", { ns: "settings" }),
      icon: calendarOutline,
    },
    {
      id: "language",
      label: t("language", { ns: "settings" }),
      icon: languageOutline,
    },
    {
      id: "privacy",
      label: t("privacyBlocking", { ns: "settings" }),
      icon: banOutline,
    },
    {
      id: "connected-banks",
      label: t("linkedAccounts", { ns: "settings" }),
      glyph: Landmark,
    },
    {
      id: "support",
      label: t("support", { ns: "settings" }),
      icon: chatbubbleEllipsesOutline,
    },
    {
      id: "clear-data",
      label: t("clearLocalData", { ns: "settings" }),
      glyph: Trash,
    },
  ];
  const dateOptions = dateStyleSchema.options.map((id) => ({
    id,
    label: t(
      (
        {
          short: "dateFormatShort",
          medium: "dateFormatMedium",
          long: "dateFormatLong",
        } as const
      )[id],
      {
        ns: "settings",
        date: DateUtils.formatDate("2025-01-15", preferences.formatLocale, id),
      },
    ),
  }));
  const selected =
    editing === "dateFormat"
      ? (draft.dateFormat ?? "short")
      : editing
        ? draft[editing]
        : undefined;
  const committed =
    editing === "dateFormat"
      ? (preferences.dateFormat ?? "short")
      : editing
        ? preferences[editing]
        : undefined;
  const options =
    editing === "dateFormat"
      ? dateOptions
      : editing === "language"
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
                    <Icon ionIcon={section.icon} icon={section.glyph} />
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
            <TimezoneSettingsMount />
            <DeferredSettingsCard kind="notifications" />
            <IonCard id="date-format">
              <IonCardHeader>
                <IonCardTitle>
                  <div className="section-header">
                    <Icon ionIcon={calendarOutline} />
                    <span>{t("dateFormat", { ns: "settings" })}</span>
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
                  {t("dateFormatDescription", { ns: "settings" })}
                </p>
                <IonList lines="none">
                  <IonItem
                    ref={dateFormatItem}
                    button
                    detail={false}
                    className="date-format-item"
                    disabled={pending}
                    aria-label={t("dateFormat", { ns: "settings" })}
                    onClick={(event) => edit("dateFormat", event.currentTarget)}
                  >
                    <IonLabel>{t("dateFormat", { ns: "settings" })}</IonLabel>
                    <IonNote slot="end" className="date-format-choice">
                      <span>
                        {
                          dateOptions.find(
                            (option) =>
                              option.id === (preferences.dateFormat ?? "short"),
                          )?.label
                        }
                      </span>
                      <IonIcon
                        icon={caretDownSharp}
                        aria-hidden="true"
                        className="date-format-icon"
                      />
                    </IonNote>
                  </IonItem>
                </IonList>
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
                    onClick={(event) => edit("language", event.currentTarget)}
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
                    onClick={(event) =>
                      edit("formatLocale", event.currentTarget)
                    }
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
                      preferences.dateFormat ?? "short",
                    ),
                  })}
                </p>
              </IonCardContent>
            </IonCard>
            <InvitationBlockSettings />
            <DeferredSettingsCard kind="banks" />
            <DeferredSettingsCard kind="support" />
            <DevicePreferencesResetCard />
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
        dirty={editing !== null && selected !== committed}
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
                className={`selection-modal-item ${editing && selected === option.id ? "selection-modal-item-selected" : ""}`}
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
                {editing && selected === option.id && (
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
