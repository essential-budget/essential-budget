import { createInstance } from "i18next";
import type * as SettingsCatalog from "@essential-budget/platform/settings-catalog";
import {
  commonEn,
  commonEs,
  errorsEn,
  errorsEs,
  initialPreferences,
  devicePreferenceDefaults,
  preferencesSchema,
  pseudoCatalog,
  type PreferenceStore,
  type BudgetGridLayout,
  type AccountGridLayout,
  type FlowGridLayout,
  type HistoryGridLayout,
  type SavedPlannerPreferences,
  type SavedChartPreferences,
  type Preferences,
  type BudgetDestination,
  type PreviewLocale,
  UiError,
} from "@essential-budget/platform";

interface SessionOptions {
  store: PreferenceStore;
  browserLanguage: string;
  defaultPreferences?: Preferences;
  timeZone: string;
  preview?: PreviewLocale;
  development: boolean;
  reportMissing: (namespace: string, key: string) => void;
  namespaceTimeoutMs?: number;
  loadSettings?: () => Promise<typeof SettingsCatalog>;
}

/** Bootstrap creates one instance per instance/user scope and disposes the previous session. */
export async function createLocaleSession(options: SessionOptions) {
  const defaultPreferences = devicePreferenceDefaults(
    options.defaultPreferences,
    options.browserLanguage,
  );
  const i18n = createInstance();
  let stored: unknown;
  let readFailed = false;
  try {
    stored = options.store.read();
    if (stored !== undefined && !preferencesSchema.safeParse(stored).success)
      readFailed = true;
  } catch {
    readFailed = true;
  }
  let preferences = initialPreferences(stored, options.browserLanguage);
  let disposed = false;
  let saving = false;
  const listeners = new Set<() => void>();
  const resources = {
    en: { common: commonEn, errors: errorsEn },
    es: { common: commonEs, errors: errorsEs },
    ...(options.preview
      ? {
          [options.preview]: {
            common: pseudoCatalog(commonEn, options.preview),
            errors: pseudoCatalog(errorsEn, options.preview),
          },
        }
      : {}),
  };
  await i18n.init({
    resources,
    lng: options.preview ?? preferences.language,
    fallbackLng: "en",
    supportedLngs: ["en", "es", "en-XA", "en-XB"],
    ns: ["common", "errors"],
    defaultNS: "common",
    returnNull: false,
    interpolation: { escapeValue: false },
    saveMissing: options.development,
    missingKeyHandler: (_languages, namespace, key) => {
      if (options.development) options.reportMissing(namespace, key);
    },
  });
  let settings: Promise<void> | undefined;
  let cancelLoad = () => {};
  function savePresentation(input: Preferences) {
    if (disposed || saving) throw new UiError("preferences_save");
    const next = preferencesSchema.safeParse(input);
    if (!next.success) throw new UiError("invalid_input");
    saving = true;
    try {
      options.store.write(next.data);
      if (disposed) throw new UiError("preferences_save");
      preferences = next.data;
      for (const listener of listeners) listener();
    } catch {
      throw new UiError("preferences_save");
    } finally {
      saving = false;
    }
  }
  function saveGrid(
    kind: "budgets" | "accounts" | "flows" | "history",
    layout:
      BudgetGridLayout | AccountGridLayout | FlowGridLayout | HistoryGridLayout,
  ) {
    savePresentation({
      ...preferences,
      gridLayouts: { ...preferences.gridLayouts, [kind]: layout },
    });
  }
  async function save(input: Preferences, signal: AbortSignal) {
    if (disposed || signal.aborted || saving)
      throw new UiError("preferences_save");
    const next = preferencesSchema.safeParse(input);
    if (!next.success) throw new UiError("invalid_input");
    saving = true;
    try {
      await i18n.changeLanguage(options.preview ?? next.data.language);
      if (disposed || signal.aborted) throw new UiError("preferences_save");
      options.store.write(next.data);
      preferences = next.data;
      for (const listener of listeners) listener();
    } catch {
      if (!disposed)
        await i18n.changeLanguage(options.preview ?? preferences.language);
      throw new UiError("preferences_save");
    } finally {
      saving = false;
    }
  }
  const session = {
    i18n,
    timeZone: options.timeZone,
    readFailed,
    direction:
      options.preview === "en-XB" ? ("rtl" as const) : ("ltr" as const),
    getPreferences: () => preferences,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    loadSettings: () => {
      if (disposed) return Promise.reject(new UiError("translation_load"));
      if (settings) return settings;
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_resolve, reject) => {
        cancelLoad = () => {
          clearTimeout(timer);
          reject(new UiError("translation_load"));
        };
        timer = setTimeout(cancelLoad, options.namespaceTimeoutMs ?? 15_000);
      });
      settings = Promise.race([
        Promise.resolve().then(
          options.loadSettings ??
            (() => import("@essential-budget/platform/settings-catalog")),
        ),
        timeout,
      ])
        .then(({ settingsEn, settingsEs }) => {
          if (disposed) throw new UiError("translation_load");
          i18n.addResourceBundle("en", "settings", settingsEn);
          i18n.addResourceBundle("es", "settings", settingsEs);
          if (options.preview)
            i18n.addResourceBundle(
              options.preview,
              "settings",
              pseudoCatalog(settingsEn, options.preview),
            );
        })
        .catch(() => {
          settings = undefined;
          throw new UiError("translation_load");
        })
        .finally(() => {
          clearTimeout(timer);
          cancelLoad = () => {};
        });
      return settings;
    },
    save,
    reset: (signal: AbortSignal) => save(defaultPreferences, signal),
    saveBudgetGrid: (layout: BudgetGridLayout) => saveGrid("budgets", layout),
    saveBudgetDestination: (budgetDestination: BudgetDestination) =>
      savePresentation({ ...preferences, budgetDestination }),
    saveAccountGrid: (layout: AccountGridLayout) =>
      saveGrid("accounts", layout),
    saveFlowGrid: (layout: FlowGridLayout) => saveGrid("flows", layout),
    saveHistoryGrid: (layout: HistoryGridLayout) => saveGrid("history", layout),
    saveChartPreferences: (chartPreferences: SavedChartPreferences) =>
      savePresentation({ ...preferences, chartPreferences }),
    savePlannerPreferences: (plannerPreferences: SavedPlannerPreferences) =>
      savePresentation({ ...preferences, plannerPreferences }),
    savePlannerHeaderType: (plannerHeaderType: number) =>
      savePresentation({ ...preferences, plannerHeaderType }),
    savePlannerMaxEvents: (maxEventsPerDay: number | null) =>
      savePresentation({ ...preferences, maxEventsPerDay }),
    dispose: () => {
      disposed = true;
      cancelLoad();
      listeners.clear();
      i18n.off("languageChanged");
    },
  };
  return session;
}
export type LocaleSession = Awaited<ReturnType<typeof createLocaleSession>>;
