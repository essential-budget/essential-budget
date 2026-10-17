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
