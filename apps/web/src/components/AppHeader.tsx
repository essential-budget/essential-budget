import { NotificationBell } from "../NotificationBell.js";
import { useNotificationCenter } from "../NotificationContext.js";
import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import {
  IonHeader,
  IonList,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonSearchbar,
} from "@ionic/react";
import {
  speedometerOutline,
  menuOutline,
  moon,
  sunny,
  searchOutline,
} from "ionicons/icons";
import { Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocaleSession } from "../LocaleProvider.js";
import { useNavigation } from "../useNavigation.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { useInputAccessibility } from "./useInputAccessibility.js";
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
  onSearch,
  searchQuery = "",
  filteredCount = 0,
  additionalToolbar,
}: {
  featureName?: string;
  contextName?: string | undefined;
  onSearch?: (query: string) => void;
  searchQuery?: string;
  filteredCount?: number;
  additionalToolbar?: ReactNode;
}) {
  const { t } = useTranslation();
  const browser = useBrowserSession();
  const hasNotifications = useNotificationCenter() !== null;
  const { session, preferences } = useLocaleSession();
  const { navigate } = useNavigation();
  const [showSearch, setShowSearch] = useState(false);
  const [showSearchButton, setShowSearchButton] = useState(true);
  const searchbar = useRef<HTMLIonSearchbarElement>(null);
  const searchAccessibility = useInputAccessibility(t("searchBar"));
  const bindSearch = useCallback(
    (host: HTMLIonSearchbarElement | null) => {
      searchbar.current = host;
      searchAccessibility(host);
    },
    [searchAccessibility],
  );
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchValue, setSearchValue] = useState(searchQuery);
  useEffect(() => {
    setSearchValue(searchQuery);
  }, [searchQuery]);
  useEffect(() => {
    setShowSearch(false);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [onSearch]);
  useEffect(() => {
    if (!showSearch) return;
    const frame = requestAnimationFrame(() => {
      void searchbar.current?.setFocus();
    });
    return () => cancelAnimationFrame(frame);
  }, [showSearch]);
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
  useEffect(() => () => operation.current?.abort(), [session.save]);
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
        const reserved = (hasNotifications ? 132 : 88) * scale;
        setShowSearchButton(
          Boolean(onSearch) &&
            container.offsetWidth - left.offsetWidth - reserved >=
              44 * scale + 8,
        );
        // Reserve the mounted notification control before fitting optional actions.
        setShowThemeToggle(
          container.offsetWidth - left.offsetWidth - reserved >= 88 * scale + 8,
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
  }, [onSearch, hasNotifications]);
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
            <NotificationBell />
            {onSearch && showSearchButton && (
              <div className="search-button-wrapper">
                <IconButton
                  ionIcon={searchOutline}
                  ariaLabel={t("search")}
                  badgeCount={filteredCount}
                  showBadgeWhenZero={Boolean(searchValue.trim())}
                  onClick={() => setShowSearch((value) => !value)}
                />
              </div>
            )}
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
      {onSearch && showSearch && (
        <Toolbar className="app-search-toolbar">
          <IonSearchbar
            ref={bindSearch}
            placeholder={t("search")}
            aria-label={t("searchBar")}
            value={searchValue}
            debounce={0}
            animated
            showClearButton="always"
            style={{ padding: 0, margin: 0 }}
            onIonInput={(event) => {
              const value = event.detail.value ?? "";
              setSearchValue(value);
              if (searchTimer.current) clearTimeout(searchTimer.current);
              searchTimer.current = setTimeout(() => onSearch(value), 500);
            }}
          />
        </Toolbar>
      )}
      {additionalToolbar}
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
          {onSearch && (
            <IonItem
              button
              lines="inset"
              onClick={() => {
                setMenuOpen(false);
                setShowSearch((value) => !value);
              }}
            >
              <Icon ionIcon={searchOutline} slot="start" />
              <IonLabel>{t("search")}</IonLabel>
            </IonItem>
          )}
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
