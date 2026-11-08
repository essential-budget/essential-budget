import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { I18nextProvider } from "react-i18next";
import type { LocaleSession } from "./localization.js";

const Context = createContext<LocaleSession | null>(null);
export function LocaleProvider({
  session,
  children,
}: {
  session: LocaleSession;
  children: ReactNode;
}) {
  const preferences = useSyncExternalStore(
    session.subscribe,
    session.getPreferences,
  );
  useEffect(() => {
    const updateLanguage = () => {
      document.documentElement.lang = session.i18n.language;
    };
    updateLanguage();
    document.documentElement.dir = session.direction;
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.style.setProperty(
      "--user-font-scale",
      `${16 * (preferences.fontScale ?? 1)}px`,
    );
    document.documentElement.style.setProperty(
      "--user-font-scale-factor",
      `${preferences.fontScale ?? 1}`,
    );
    const media = matchMedia("(prefers-color-scheme: dark)");
    const updateThemeColor = () => {
      document.documentElement.classList.toggle(
        "ion-palette-dark",
        preferences.theme === "dark" ||
          (preferences.theme === "system" && media.matches),
      );
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute(
          "content",
          getComputedStyle(document.documentElement)
            .getPropertyValue("--ion-background-color")
            .trim(),
        );
    };
    updateThemeColor();
    media.addEventListener("change", updateThemeColor);
    session.i18n.on("languageChanged", updateLanguage);
    return () => {
      session.i18n.off("languageChanged", updateLanguage);
      media.removeEventListener("change", updateThemeColor);
    };
  }, [session, preferences]);
  return (
    <Context.Provider value={session}>
      <I18nextProvider i18n={session.i18n}>{children}</I18nextProvider>
    </Context.Provider>
  );
}
export function useLocaleSession() {
  const session = useContext(Context);
  if (!session) throw new Error("Missing locale session");
  const preferences = useSyncExternalStore(
    session.subscribe,
    session.getPreferences,
  );
  return { session, preferences };
}
