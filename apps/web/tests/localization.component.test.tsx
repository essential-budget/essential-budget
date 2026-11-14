import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useTranslation } from "react-i18next";
import type * as SettingsCatalog from "@essential-budget/platform/settings-catalog";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider, useLocaleSession } from "../src/LocaleProvider.js";

function SessionConsumer() {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  return (
    <>
      <p>{t("items", { count: 2 })}</p>
      <output>{preferences.formatLocale}</output>
      <button
        onClick={() => {
          void session.save(
            { ...preferences, language: "es" },
            new AbortController().signal,
          );
        }}
      >
        {t("save")}
      </button>
    </>
  );
}
const options = () => ({
  store: { read: vi.fn((): unknown => undefined), write: vi.fn() },
  browserLanguage: "en-US",
  timeZone: "America/New_York",
  development: false,
  reportMissing: vi.fn(),
});

describe("session localization", () => {
  it("initializes once, changes language accessibly and preserves formatting locale", async () => {
    const input = options();
    const session = await createLocaleSession(input);
    render(
      <LocaleProvider session={session}>
        <SessionConsumer />
      </LocaleProvider>,
    );
    expect(screen.getByText("2 items")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("2 elementos")).toBeInTheDocument();
    expect(screen.getByText("en-US")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("es");
    expect(session.timeZone).toBe("America/New_York");
    expect(input.store.read).toHaveBeenCalledTimes(1);
    session.dispose();
  });
  it("keeps independent user sessions and rejects disposed session writes", async () => {
    const input = options();
    const first = await createLocaleSession(input);
    const second = await createLocaleSession(options());
    await first.save(
      { language: "es", formatLocale: "en-US", theme: "dark" },
      new AbortController().signal,
    );
    expect(second.i18n.language).toBe("en");
    first.dispose();
    await expect(
      first.save(
        { language: "en", formatLocale: "en-US", theme: "system" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("preferences_save");
    expect(input.store.write).toHaveBeenCalledTimes(1);
    second.dispose();
  });
  it("rolls back UI language and leaves preferences unchanged after storage failure", async () => {
    const input = options();
    input.store.write.mockImplementation(() => {
      throw new Error("private storage detail");
    });
    const session = await createLocaleSession(input);
    const before = session.getPreferences();
    await expect(
      session.save({ ...before, language: "es" }, new AbortController().signal),
    ).rejects.toThrow("preferences_save");
    expect(session.i18n.language).toBe("en");
    expect(session.getPreferences()).toBe(before);
    session.dispose();
  });
  it("reports blocked and corrupt storage while supplying usable defaults", async () => {
    for (const read of [
      () => {
        throw new Error("blocked");
      },
      () => ({ language: "unknown" }),
    ]) {
      const session = await createLocaleSession({
        ...options(),
        store: { read, write: vi.fn() },
        browserLanguage: "es-MX",
      });
      expect(session.readFailed).toBe(true);
      expect(session.i18n.language).toBe("es");
      session.dispose();
    }
  });
  it("loads feature resources once and retries a failed load without using stale results", async () => {
    const loadSettings = vi.fn(
      () => import("@essential-budget/platform/settings-catalog"),
    );
    loadSettings.mockRejectedValueOnce(new Error("offline"));
    const session = await createLocaleSession({ ...options(), loadSettings });
    expect(session.i18n.hasResourceBundle("en", "settings")).toBe(false);
    await expect(session.loadSettings()).rejects.toThrow("translation_load");
    await Promise.all([session.loadSettings(), session.loadSettings()]);
    expect(loadSettings).toHaveBeenCalledTimes(2);
    expect(session.i18n.t("title", { ns: "settings" })).toBe("Settings");
    session.dispose();
    await expect(session.loadSettings()).rejects.toThrow("translation_load");
  });
  it("drops late namespace results when a user session is disposed", async () => {
    let finish!: (value: typeof SettingsCatalog) => void;
    const session = await createLocaleSession({
      ...options(),
      loadSettings: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const request = session.loadSettings();
    await Promise.resolve();
    const rejected = expect(request).rejects.toThrow("translation_load");
    session.dispose();
    finish(await import("@essential-budget/platform/settings-catalog"));
    await rejected;
    expect(session.i18n.hasResourceBundle("en", "settings")).toBe(false);
  });
  it("bounds a stalled namespace load and allows a later retry", async () => {
    const loader = vi.fn(
      () => import("@essential-budget/platform/settings-catalog"),
    );
    loader.mockImplementationOnce(() => new Promise(() => {}));
    const session = await createLocaleSession({
      ...options(),
      loadSettings: loader,
      namespaceTimeoutMs: 10,
    });
    await expect(session.loadSettings()).rejects.toThrow("translation_load");
    await session.loadSettings();
    expect(session.i18n.t("title", { ns: "settings" })).toBe("Settings");
    session.dispose();
  });
  it("prevents duplicate and canceled preference writes", async () => {
    const input = options();
    const session = await createLocaleSession(input);
    const controller = new AbortController();
    const pending = session.save(
      { language: "es", formatLocale: "en-US", theme: "dark" },
      controller.signal,
    );
    controller.abort();
    await expect(
      session.save(session.getPreferences(), controller.signal),
    ).rejects.toThrow("preferences_save");
    await expect(pending).rejects.toThrow("preferences_save");
    expect(input.store.write).not.toHaveBeenCalled();
    expect(session.i18n.language).toBe("en");
    session.dispose();
  });
  it.each([true, false])(
    "logs missing keys only in development=%s",
    async (development) => {
      const input = { ...options(), development };
      const session = await createLocaleSession(input);
      const handler = session.i18n.options.missingKeyHandler;
      if (typeof handler !== "function") throw new Error("Missing handler");
      handler(["en"], "common", "synthetic_missing", "", false, {});
      expect(input.reportMissing).toHaveBeenCalledTimes(development ? 1 : 0);
      session.dispose();
    },
  );
  it("renders RTL and expanded feature resources without changing stored language", async () => {
    const session = await createLocaleSession({
      ...options(),
      preview: "en-XB",
    });
    await session.loadSettings();
    render(
      <LocaleProvider session={session}>
        <SessionConsumer />
      </LocaleProvider>,
    );
    expect(document.documentElement.dir).toBe("rtl");
    expect(session.i18n.t("title", { ns: "settings" })).toContain("[Settings]");
    await act(() =>
      session.save(
        { language: "es", formatLocale: "es-ES", theme: "dark" },
        new AbortController().signal,
      ),
    );
    expect(session.i18n.language).toBe("en-XB");
    expect(session.getPreferences().language).toBe("es");
    session.dispose();
  });
});

it("saves grid layouts in the current locale scope, preserves other preferences and leaves failed/disposed writes unapplied", async () => {
  const {
    defaultBudgetGridLayout,
    defaultAccountGridLayout,
    defaultFlowGridLayout,
    defaultHistoryGridLayout,
  } = await import("@essential-budget/platform");
  const input = options();
  const session = await createLocaleSession(input);
  const listener = vi.fn();
  const unsubscribe = session.subscribe(listener);
  const layout = defaultBudgetGridLayout(false);
  session.saveBudgetGrid(layout);
  expect(session.getPreferences()).toMatchObject({
    language: "en",
    gridLayouts: { budgets: layout },
  });
  expect(listener).toHaveBeenCalledTimes(1);
  await session.save(
    { ...session.getPreferences(), language: "es", fontScale: 1.5 },
    new AbortController().signal,
  );
  session.saveBudgetGrid(defaultBudgetGridLayout(true));
  expect(session.getPreferences()).toMatchObject({
    language: "es",
    fontScale: 1.5,
    gridLayouts: { budgets: { sizingMode: "autoSize" } },
  });
  const accounts = defaultAccountGridLayout(false);
  session.saveAccountGrid(accounts);
  expect(session.getPreferences().gridLayouts).toEqual({
    budgets: defaultBudgetGridLayout(true),
    accounts,
  });
  session.saveBudgetGrid(layout);
  expect(session.getPreferences().gridLayouts).toEqual({
    budgets: layout,
    accounts,
  });
  const flows = defaultFlowGridLayout(true);
  session.saveFlowGrid(flows);
  expect(session.getPreferences().gridLayouts).toEqual({
    budgets: layout,
    accounts,
    flows,
  });
  const history = {
    ...defaultHistoryGridLayout(false),
    statuses: ["deleted" as const],
  };
  session.saveHistoryGrid(history);
  expect(session.getPreferences().gridLayouts).toEqual({
    budgets: layout,
    accounts,
    flows,
    history,
  });
  session.saveAccountGrid(accounts);
  expect(session.getPreferences().gridLayouts?.flows).toEqual(flows);
  expect(session.getPreferences().gridLayouts?.history).toEqual(history);
  const before = session.getPreferences();
  input.store.write.mockImplementation(() => {
    throw new Error("unavailable");
  });
  expect(() => session.saveBudgetGrid(layout)).toThrow("preferences_save");
  expect(() => session.saveAccountGrid(defaultAccountGridLayout(true))).toThrow(
    "preferences_save",
  );
  expect(() => session.saveFlowGrid(defaultFlowGridLayout(false))).toThrow(
    "preferences_save",
  );
  expect(() => session.saveHistoryGrid({ ...history, statuses: [] })).toThrow(
    "preferences_save",
  );
  expect(session.getPreferences()).toBe(before);
  unsubscribe();
  session.dispose();
  expect(() => session.saveBudgetGrid(layout)).toThrow("preferences_save");
  expect(() => session.saveAccountGrid(accounts)).toThrow("preferences_save");
  expect(() => session.saveFlowGrid(flows)).toThrow("preferences_save");
  expect(() => session.saveHistoryGrid(history)).toThrow("preferences_save");
});

it("commits Planner preferences before publication, retains unrelated settings and recovers failed writes", async () => {
  const input = options();
  const session = await createLocaleSession(input);
  const listener = vi.fn(() => {
    expect(input.store.write).toHaveBeenLastCalledWith(
      session.getPreferences(),
    );
  });
  session.subscribe(listener);
  const planner = {
    version: 1 as const,
    viewMode: "calendar" as const,
    forecastYears: 5,
  };
  session.savePlannerPreferences(planner);
  session.savePlannerHeaderType(3);
  session.savePlannerMaxEvents(null);
  expect(session.getPreferences()).toMatchObject({
    language: "en",
    plannerPreferences: planner,
    plannerHeaderType: 3,
    maxEventsPerDay: null,
  });
  expect(listener).toHaveBeenCalledTimes(3);
  const before = session.getPreferences();
  input.store.write.mockImplementation(() => {
    throw new Error("unavailable");
  });
  expect(() => session.savePlannerMaxEvents(10)).toThrow("preferences_save");
  expect(session.getPreferences()).toBe(before);
  expect(listener).toHaveBeenCalledTimes(3);
  input.store.write.mockImplementation(() => {});
  session.savePlannerMaxEvents(10);
  expect(session.getPreferences()).toEqual({ ...before, maxEventsPerDay: 10 });
  expect(() => session.savePlannerHeaderType(6)).toThrow("invalid_input");
  expect(() =>
    session.savePlannerPreferences({ version: 1, forecastYears: 6 }),
  ).toThrow("invalid_input");
  session.dispose();
  expect(() => session.savePlannerPreferences({})).toThrow("preferences_save");
  expect(() => session.savePlannerHeaderType(0)).toThrow("preferences_save");
  expect(() => session.savePlannerMaxEvents(5)).toThrow("preferences_save");
});

it("fences reentrant and retired preference writes and refuses a Planner update during language changes", async () => {
  const input = options();
  const session = await createLocaleSession(input);
  input.store.write.mockImplementation(() => {
    expect(() => session.savePlannerHeaderType(1)).toThrow("preferences_save");
  });
  session.savePlannerMaxEvents(3);
  expect(session.getPreferences().plannerHeaderType).toBeUndefined();
  const language = session.save(
    { ...session.getPreferences(), language: "es" },
    new AbortController().signal,
  );
  expect(() => session.savePlannerPreferences({})).toThrow("preferences_save");
  await language;
  const before = session.getPreferences();
  input.store.write.mockImplementation(() => session.dispose());
  expect(() =>
    session.savePlannerPreferences({ version: 1, viewMode: "calendar" }),
  ).toThrow("preferences_save");
  expect(session.getPreferences()).toBe(before);
});

it("persists report choices before publication, retains other preferences and recovers failed writes", async () => {
  const input = options();
  const session = await createLocaleSession(input);
  session.savePlannerHeaderType(3);
  const beforeCharts = session.getPreferences();
  const chart = {
    version: 1 as const,
    report: "cashflow-sankey" as const,
    period: "yearly" as const,
    sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.5 },
  };
  const listener = vi.fn(() =>
    expect(input.store.write).toHaveBeenLastCalledWith(
      session.getPreferences(),
    ),
  );
  session.subscribe(listener);
  session.saveChartPreferences(chart);
  expect(session.getPreferences()).toEqual({
    ...beforeCharts,
    chartPreferences: chart,
  });
  const before = session.getPreferences();
  expect(() =>
    session.saveChartPreferences({
      ...chart,
      sankey: { ...chart.sankey, columnSpacingEm: 15.49 },
    }),
  ).toThrow("invalid_input");
  expect(listener).toHaveBeenCalledTimes(1);
  input.store.write.mockImplementation(() => {
    throw new Error("unavailable");
  });
  expect(() => session.saveChartPreferences({})).toThrow("preferences_save");
  expect(session.getPreferences()).toBe(before);
  expect(listener).toHaveBeenCalledTimes(1);
  input.store.write.mockImplementation(() => {});
  session.saveChartPreferences({});
  expect(session.getPreferences()).toEqual({ ...before, chartPreferences: {} });
  expect(listener).toHaveBeenCalledTimes(2);
  session.dispose();
  expect(() => session.saveChartPreferences(chart)).toThrow("preferences_save");
});

it("fences reentrant, language-change and retired report preference writes", async () => {
  const input = options();
  const session = await createLocaleSession(input);
  input.store.write.mockImplementation(() => {
    expect(() =>
      session.saveChartPreferences({ version: 1, period: "yearly" }),
    ).toThrow("preferences_save");
  });
  session.saveChartPreferences({ version: 1, period: "daily" });
  const language = session.save(
    { ...session.getPreferences(), language: "es" },
    new AbortController().signal,
  );
  expect(() => session.saveChartPreferences({})).toThrow("preferences_save");
  await language;
  expect(session.getPreferences().chartPreferences).toEqual({
    version: 1,
    period: "daily",
  });
  const before = session.getPreferences();
  input.store.write.mockImplementation(() => session.dispose());
  expect(() => session.saveChartPreferences({})).toThrow("preferences_save");
  expect(session.getPreferences()).toBe(before);
});

it("resets only the current preference record to account defaults and publishes after persistence", async () => {
  const { createPreferenceStore, preferenceKey } =
    await import("@essential-budget/platform");
  const scope = { instance: "synthetic-instance", user: "synthetic-user" };
  const key = preferenceKey(scope);
  const held = new Map([
    ["synthetic-pending-request", "held intent"],
    ["synthetic-recovery-identity", "held recovery"],
    [
      preferenceKey({ ...scope, user: "another-user" }),
      "another preference record",
    ],
  ]);
  const values = new Map(held);
  values.set(
    key,
    JSON.stringify({
      language: "en",
      formatLocale: "en-US",
      theme: "light",
      dateFormat: "long",
      fontScale: 1.5,
      budgetDestination: { kind: "calendar" },
    }),
  );
  const writes: string[] = [];
  const store = createPreferenceStore(
    {
      getItem: (name) => values.get(name) ?? null,
      setItem: (name, value) => {
        writes.push(name);
        values.set(name, value);
      },
    },
    scope,
  );
  const defaults = {
    language: "es" as const,
    formatLocale: "es-ES",
    theme: "dark" as const,
  };
  const session = await createLocaleSession({
    ...options(),
    store,
    defaultPreferences: defaults,
  });
  const published = vi.fn(() => {
    expect(JSON.parse(values.get(key)!)).toEqual(session.getPreferences());
    expect(session.i18n.language).toBe("es");
  });
  session.subscribe(published);
  await session.reset(new AbortController().signal);
  expect(session.getPreferences()).toEqual(defaults);
  expect(session.timeZone).toBe("America/New_York");
  expect(writes).toEqual([key]);
  expect(published).toHaveBeenCalledTimes(1);
  expect(new Map([...values].filter(([name]) => name !== key))).toEqual(held);
  session.dispose();
});

it("keeps committed preferences after a failed reset and permits an explicit retry", async () => {
  const input = options();
  input.store.read.mockReturnValue({
    language: "en",
    formatLocale: "en-US",
    theme: "light",
    dateFormat: "long",
    fontScale: 1.5,
  });
  const defaults = {
    language: "es" as const,
    formatLocale: "es-ES",
    theme: "system" as const,
  };
  const session = await createLocaleSession({
    ...input,
    defaultPreferences: defaults,
  });
  const before = session.getPreferences(),
    published = vi.fn();
  session.subscribe(published);
  input.store.write.mockImplementationOnce(() => {
    throw Error("Synthetic storage refusal");
  });
  await expect(session.reset(new AbortController().signal)).rejects.toThrow(
    "preferences_save",
  );
  expect(session.getPreferences()).toBe(before);
  expect(session.i18n.language).toBe("en");
  expect(published).not.toHaveBeenCalled();
  await session.reset(new AbortController().signal);
  expect(session.getPreferences()).toEqual(defaults);
  expect(published).toHaveBeenCalledTimes(1);
  session.dispose();
});

it("serializes device resets and never publishes canceled or retired reset writes", async () => {
  const input = options();
  const session = await createLocaleSession({
    ...input,
    defaultPreferences: {
      language: "es",
      formatLocale: "es-ES",
      theme: "dark",
    },
  });
  const before = session.getPreferences();
  const controller = new AbortController();
  const pending = session.reset(controller.signal);
  const duplicate = expect(
    session.reset(new AbortController().signal),
  ).rejects.toThrow("preferences_save");
  controller.abort();
  await duplicate;
  await expect(pending).rejects.toThrow("preferences_save");
  expect(session.getPreferences()).toBe(before);
  expect(input.store.write).not.toHaveBeenCalled();
  const retired = session.reset(new AbortController().signal);
  session.dispose();
  await expect(retired).rejects.toThrow("preferences_save");
  expect(input.store.write).not.toHaveBeenCalled();
});
