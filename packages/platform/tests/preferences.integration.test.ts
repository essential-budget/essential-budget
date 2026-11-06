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
  first.write({ language: "es", formatLocale: "en-US", theme: "system" });
  expect(first.read()).toEqual({
    language: "es",
    formatLocale: "en-US",
    theme: "system",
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
