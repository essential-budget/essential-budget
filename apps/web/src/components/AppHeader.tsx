import { useEffect, useRef, useState } from "react";
import {
  IonHeader,
  IonList,
  IonItem,
  IonItemDivider,
  IonLabel,
} from "@ionic/react";
import { speedometerOutline, menuOutline, moon, sunny } from "ionicons/icons";
import { Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocaleSession } from "../LocaleProvider.js";
import { useNavigation } from "../useNavigation.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { Toolbar } from "./Toolbar.js";
import { Icon } from "./Icon.js";
import { IconButton } from "./IconButton.js";
import { BrowserMenuItems } from "../BrowserMenuItems.js";
import { useBrowserSession } from "../BrowserSessionProvider.js";
import "./AppHeader.scss";
import "./MainMenu.scss";

export function AppHeader({
  featureName,
  contextName,
}: {
  featureName?: string;
  contextName?: string;
}) {
  const { t } = useTranslation();
  const browser = useBrowserSession();
  const { session, preferences } = useLocaleSession();
  const { navigate } = useNavigation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showThemeToggle, setShowThemeToggle] = useState(true);
  const [dark, setDark] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const headerButtonsRef = useRef<HTMLDivElement>(null);
  const leftSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () =>
      setDark(
        preferences.theme === "dark" ||
          (preferences.theme === "system" && media.matches),
      );
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [preferences.theme]);
  useEffect(() => () => operation.current?.abort(), [session]);
  useEffect(() => {
    const container = headerButtonsRef.current;
    const left = leftSectionRef.current;
    if (!container || !left) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const scale =
          parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(
              "--user-font-scale-factor",
            ),
          ) || 1;
        // Preserve the original visibility budget; the notification slot is added with its feature.
        setShowThemeToggle(
          container.offsetWidth - left.offsetWidth - 88 * scale >=
            88 * scale + 8,
        );
      });
    };
    const resize = new ResizeObserver(update);
    resize.observe(container);
    resize.observe(left);
    const mutation = new MutationObserver(update);
    mutation.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
    update();
    return () => {
      resize.disconnect();
      mutation.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const toggleTheme = async () => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setSaveFailed(false);
    try {
      await session.save(
        { ...preferences, theme: dark ? "light" : "dark" },
        controller.signal,
      );
    } catch {
      if (!controller.signal.aborted) setSaveFailed(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
      if (operation.current === controller) operation.current = null;
    }
  };
  const open = (path: string) => {
    setMenuOpen(false);
    navigate(path);
  };
  return (
    <IonHeader className="app-header">
      <Toolbar className="app-header-toolbar">
        <div className="header-buttons" ref={headerButtonsRef}>
          <div className="left-section" ref={leftSectionRef}>
            <div className="logo-title-row">
              <img
                src="/logo.png"
                alt=""
                className="logo authenticated"
                role="button"
                tabIndex={0}
                onClick={() => navigate("/")}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    navigate("/");
                  }
                }}
                aria-label={t("goHome")}
              />
              <div className="title-area">
                <div className="title-wrapper">
                  <div
                    className={`app-title ${contextName ? "budget-selected" : ""}`}
                    role="heading"
                    aria-level={1}
                  >
                    {featureName || t("brand")}
                  </div>
                </div>
                {contextName && (
                  <div className="budget-name desktop-only" title={contextName}>
                    <span className="budget-chip">{contextName}</span>
                  </div>
                )}
              </div>
            </div>
            {contextName && (
              <div className="budget-name mobile-only" title={contextName}>
                <span className="budget-chip">{contextName}</span>
              </div>
            )}
          </div>
          <div className="right-buttons">
            {showThemeToggle && (
              <div className="theme-toggle-wrapper">
                <IconButton
                  ionIcon={dark ? moon : sunny}
                  ariaLabel={t(dark ? "switchLight" : "switchDark")}
                  disabled={pending}
                  onClick={() => {
                    void toggleTheme();
                  }}
                />
              </div>
            )}
            <IconButton
              ionIcon={menuOutline}
              ariaLabel={t("menu")}
              onClick={() => setMenuOpen(true)}
            />
          </div>
        </div>
      </Toolbar>
      {saveFailed && (
        <p role="alert">{t("preferences_save", { ns: "errors" })}</p>
      )}
      <StandardModalLayout
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={t("mainMenu")}
        className="main-menu-modal"
      >
        <IonList className="popover-menu-content">
          {browser && (
            <BrowserMenuItems controller={browser.controller} open={open} />
          )}
          <IonItemDivider>
            <IonLabel>{t("app")}</IonLabel>
          </IonItemDivider>
          <IonItem button lines="inset" onClick={() => open("/")}>
            <Icon ionIcon={speedometerOutline} slot="start" />
            <IonLabel>{t("dashboard")}</IonLabel>
          </IonItem>
          <IonItemDivider>
            <IonLabel>{t("user")}</IonLabel>
          </IonItemDivider>
          <IonItem button onClick={() => open("/user/settings")}>
            <Icon icon={Settings2} slot="start" />
            <IonLabel>{t("preferences")}</IonLabel>
          </IonItem>
          <IonItem lines="none" className="version-item">
            <IonLabel className="version-label">
              {t("versionLabel", { version: import.meta.env.VITE_APP_VERSION })}
            </IonLabel>
          </IonItem>
        </IonList>
      </StandardModalLayout>
    </IonHeader>
  );
}
