import { expect, it } from "vitest";
import { createPreferenceStore } from "../src/preferences.js";

it("isolates persisted settings, validates writes and reports corrupt or unavailable storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const first = createPreferenceStore(storage, {
    instance: "test-a",
    user: "test-user",
  });
  const second = createPreferenceStore(storage, {
    instance: "test-b",
    user: "test-user",
  });
  expect(first.read()).toBeUndefined();
  first.write({
    language: "es",
    formatLocale: "en-US",
    theme: "system",
    dateFormat: "long",
  });
  expect(first.read()).toEqual({
    language: "es",
    formatLocale: "en-US",
    theme: "system",
    dateFormat: "long",
  });
  expect(second.read()).toBeUndefined();
  const corrupt = createPreferenceStore(
    {
      getItem: () => "{",
      setItem: () => {
        throw new Error("unavailable");
      },
    },
    { instance: "test", user: "test" },
  );
  expect(() => corrupt.read()).toThrow();
  expect(() =>
    corrupt.write({ language: "en", formatLocale: "en-US", theme: "system" }),
  ).toThrow("unavailable");
});

it("persists complete grid layouts across reload without crossing user or instance scopes", async () => {
  const { defaultBudgetGridLayout, defaultFlowGridLayout } =
    await import("@essential-budget/core/grid-preferences");
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const scope = { instance: "grid-instance", user: "grid-person" };
  const store = createPreferenceStore(storage, scope);
  const layout = defaultBudgetGridLayout(true);
  const flows = defaultFlowGridLayout(true);
  flows.columns[5]!.hide = true;
  layout.columns[1]!.hide = true;
  store.write({
    language: "en",
    formatLocale: "en-US",
    theme: "system",
    gridLayouts: { budgets: layout, flows },
  });
  expect(createPreferenceStore(storage, scope).read()).toMatchObject({
    gridLayouts: { budgets: layout, flows },
  });
  expect(
    createPreferenceStore(storage, { ...scope, user: "another-person" }).read(),
  ).toBeUndefined();
  expect(
    createPreferenceStore(storage, {
      ...scope,
      instance: "another-instance",
    }).read(),
  ).toBeUndefined();
  layout.columns[1]!.hide = false;
  flows.columns[5]!.hide = false;
  expect(createPreferenceStore(storage, scope).read()).toMatchObject({
    gridLayouts: {
      flows: {
        columns: [
          { colId: "name" },
          { colId: "type" },
          { colId: "category" },
          { colId: "account" },
          { colId: "autoPay" },
          { colId: "spansPeriod", hide: true },
        ],
      },
      budgets: {
        columns: [
          { colId: "name", hide: false },
          { colId: "theme", hide: true },
          { colId: "iconSet", hide: false },
          { colId: "sharing", hide: false },
        ],
      },
    },
  });
});

it("round-trips exact Planner facts without crossing person or instance scopes", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const scope = { instance: "planner-instance", user: "planner-person" };
  const plannerPreferences = {
    version: 1 as const,
    forecastYears: 4,
    viewMode: "calendar" as const,
    grid: {
      sizingMode: "autoSize" as const,
      autoSizedOnce: true,
      columns: [
        {
          kind: "field" as const,
          field: "name" as const,
          hidden: null,
          width: 155.75,
          flex: null,
          pinned: "left" as const,
        },
        {
          kind: "historical-account" as const,
          budgetId: "00000000-0000-4000-8000-000000000020",
          accountId: "00000000-0000-4000-8000-000000000021",
          hidden: false,
          width: 133.5,
        },
      ],
    },
  };
  const input = {
    language: "es" as const,
    formatLocale: "es-MX",
    theme: "dark" as const,
    plannerPreferences,
    plannerHeaderType: 5,
    maxEventsPerDay: null,
  };
  const first = createPreferenceStore(storage, scope);
  first.write(input);
  expect(createPreferenceStore(storage, scope).read()).toEqual(input);
  expect(
    createPreferenceStore(storage, { ...scope, user: "other-person" }).read(),
  ).toBeUndefined();
  expect(
    createPreferenceStore(storage, {
      ...scope,
      instance: "other-instance",
    }).read(),
  ).toBeUndefined();
  expect(() =>
    first.write({
      ...input,
      plannerPreferences: {
        version: 1,
        grid: {
          columns: [
            plannerPreferences.grid.columns[0]!,
            plannerPreferences.grid.columns[0]!,
          ],
        },
      },
    }),
  ).toThrow();
  expect(first.read()).toEqual(input);
  plannerPreferences.grid.columns[0]!.width = 170;
  expect(first.read()).not.toEqual(input);
});
