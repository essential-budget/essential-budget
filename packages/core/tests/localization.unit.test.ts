import { describe, expect, it } from "vitest";
import { chartPreferencesFixture } from "./chart-preferences-fixture.js";
import {
  catalogIssues,
  captureDevicePreferences,
  initialPreferences,
  devicePreferenceDefaults,
  navigationTarget,
  preferenceKey,
  preferencesSchema,
  previewLocale,
  pseudoCatalog,
  UiError,
  uiErrorCodeSchema,
} from "../src/localization.js";
import { commonEn, commonEs, errorsEn, errorsEs } from "../src/catalogs.js";
import { settingsEn, settingsEs } from "../src/settings-catalog.js";
import { domainErrorCodeSchema } from "../src/primitives.js";

describe("localization contracts", () => {
  it("uses browser language defaults only when the reset scope has no seed", () => {
    expect(devicePreferenceDefaults(undefined, "es-MX")).toEqual({
      language: "es",
      formatLocale: "es-ES",
      theme: "system",
    });
    expect(devicePreferenceDefaults(undefined, "fr-FR")).toEqual({
      language: "en",
      formatLocale: "en-US",
      theme: "system",
    });
  });
  it("resets optional presentation choices without mutating the trusted scope seed", () => {
    const seed = {
      language: "es",
      formatLocale: "en-US",
      theme: "dark",
      fontScale: 1.5,
      dateFormat: "long",
      budgetDestination: { kind: "calendar" },
      plannerPreferences: {
        version: 1,
        viewMode: "calendar",
        forecastYears: 4,
      },
      chartPreferences: chartPreferencesFixture(),
      plannerHeaderType: 3,
      maxEventsPerDay: null,
    };
    const before = structuredClone(seed);
    const result = devicePreferenceDefaults(seed, "en-US");
    expect(result).toEqual({
      language: "es",
      formatLocale: "en-US",
      theme: "dark",
    });
    expect(result).not.toBe(seed);
    expect(seed).toEqual(before);
  });
  it("rejects malformed reset seeds instead of silently choosing another profile's defaults", () => {
    for (const seed of [
      null,
      {},
      { language: "es", formatLocale: "es-ES", theme: "unknown" },
      { language: "en", formatLocale: "en-US", theme: "system", extra: true },
    ])
      expect(() => devicePreferenceDefaults(seed, "en-US")).toThrow();
  });

  it("keeps date format independent of locale and preserves omission until explicit device capture", () => {
    const base = { language: "es", formatLocale: "en-US", theme: "system" };
    expect(preferencesSchema.parse(base)).not.toHaveProperty("dateFormat");
    for (const dateFormat of ["short", "medium", "long"]) {
      const input = { ...base, dateFormat };
      expect(initialPreferences(input, "en")).toEqual(input);
      expect(captureDevicePreferences(input)).toMatchObject(input);
      expect(input).toEqual({ ...base, dateFormat });
    }
    for (const dateFormat of [null, 0, true, {}, [], "locale", "full"]) {
      expect(preferencesSchema.safeParse({ ...base, dateFormat }).success).toBe(
        false,
      );
      expect(() => captureDevicePreferences({ ...base, dateFormat })).toThrow();
    }
  });
  it("captures effective report and Planner device defaults and preserves explicit choices without mutation", () => {
    const base = { language: "en", formatLocale: "en-US", theme: "system" };
    expect(captureDevicePreferences(base)).toEqual({
      ...base,
      dateFormat: "short",
      budgetDestination: { kind: "planner" },
      chartPreferences: {},
      plannerPreferences: {},
      plannerHeaderType: 1,
      maxEventsPerDay: 5,
    });
    expect(base).toEqual({
      language: "en",
      formatLocale: "en-US",
      theme: "system",
    });
    const explicit = {
      ...base,
      dateFormat: "long",
      budgetDestination: { kind: "report", report: "receipt-recap" },
      chartPreferences: chartPreferencesFixture(),
      plannerPreferences: {
        version: 1,
        viewMode: "calendar",
        forecastYears: 4,
      },
      plannerHeaderType: 0,
      maxEventsPerDay: null,
    };
    const captured = captureDevicePreferences(explicit);
    expect(captured).toEqual(explicit);
    expect(captured.chartPreferences).not.toBe(explicit.chartPreferences);
    expect(captured.plannerPreferences).not.toBe(explicit.plannerPreferences);
    expect(
      captureDevicePreferences({ ...explicit, maxEventsPerDay: 30 }),
    ).toEqual({
      ...explicit,
      maxEventsPerDay: 30,
    });
    for (const input of [
      null,
      {},
      { ...base, plannerHeaderType: 6 },
      { ...base, extra: true },
      {
        ...base,
        chartPreferences: {
          version: 1,
          sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.49 },
        },
      },
      { ...base, chartPreferences: { version: 1, report: "receipt-area" } },
    ])
      expect(() => captureDevicePreferences(input)).toThrow();
  });
  it("has complete Spanish keys, plural forms and interpolation tokens", () => {
    for (const [reference, translated] of [
      [commonEn, commonEs],
      [errorsEn, errorsEs],
      [settingsEn, settingsEs],
    ])
      expect(catalogIssues(reference!, translated!)).toEqual([]);
    for (const code of domainErrorCodeSchema.options)
      expect(errorsEn[code]).toBeTruthy();
    for (const code of uiErrorCodeSchema.options)
      expect(errorsEs[code]).toBeTruthy();
    expect(new UiError("timeout").code).toBe("timeout");
  });
  it("rejects missing/extra/empty translations, token and plural drift", () => {
    expect(
      catalogIssues(
        {
          missing: "Missing",
          empty: "Empty",
          token: "{{name}}",
          cats_one: "{{count}} cat",
        },
        {
          empty: "",
          token: "{{amount}}",
          extra: "Extra",
          cats_one: "{{ count }} gato",
        },
      ),
    ).toEqual([
      "missing:missing",
      "missing:empty",
      "interpolation:token",
      "plural:cats_one",
      "missing:extra",
    ]);
  });
  it.each(["es", "es-MX", "ES-es"])(
    "initializes Spanish for %s",
    (language) => {
      expect(initialPreferences(undefined, language)).toEqual({
        language: "es",
        formatLocale: "es-ES",
        theme: "system",
      });
    },
  );
  it.each(["en-US", "fr", "esperanto", ""])(
    "defaults unsupported %s to English",
    (language) => {
      expect(
        initialPreferences({ language: "es", theme: "unknown" }, language),
      ).toEqual({ language: "en", formatLocale: "en-US", theme: "system" });
    },
  );
  it("restores validated independent preferences without sharing mutable input", () => {
    const stored = { language: "es", formatLocale: "en-US", theme: "dark" };
    const actual = initialPreferences(stored, "en");
    expect(actual).toEqual(stored);
    expect(actual).not.toBe(stored);
    expect(
      preferencesSchema.safeParse({ ...stored, secret: "untrusted" }).success,
    ).toBe(false);
  });
  it("isolates both instance and user and encodes separator collisions", () => {
    const values = [
      { instance: "a", user: "b:c" },
      { instance: "a:b", user: "c" },
      { instance: "a", user: "c" },
    ];
    expect(new Set(values.map(preferenceKey)).size).toBe(3);
    expect(() => preferenceKey({ instance: "", user: "u" })).toThrow();
  });
  it("keeps old preference records valid and bounds optional text scaling", () => {
    const stored = { language: "en", formatLocale: "en-US", theme: "system" };
    expect(preferencesSchema.parse(stored)).toEqual(stored);
    for (const fontScale of [0.75, 1, 1.5, 2]) {
      expect(initialPreferences({ ...stored, fontScale }, "es")).toEqual({
        ...stored,
        fontScale,
      });
    }
    for (const fontScale of [0.74, 2.01, Number.NaN, Infinity, "1.5", null]) {
      expect(
        preferencesSchema.safeParse({ ...stored, fontScale }).success,
      ).toBe(false);
    }
  });
  it("exposes pseudo-locales only during development", () => {
    expect(previewLocale("en-XA", true)).toBe("en-XA");
    expect(previewLocale("en-XB", true)).toBe("en-XB");
    expect(previewLocale("es", true)).toBeUndefined();
    expect(previewLocale("en-XA", false)).toBeUndefined();
    expect(previewLocale(null, true)).toBeUndefined();
  });
  it("retains optional Planner choices and validates identity and database scalar bounds", () => {
    const base = { language: "en", formatLocale: "en-US", theme: "system" };
    const column = {
      kind: "field",
      field: "name",
      width: 121.25,
      hidden: null,
    };
    const plannerPreferences = {
      version: 1,
      viewMode: "calendar",
      forecastYears: 5,
      grid: { columns: [column] },
    };
    for (const plannerHeaderType of [0, 1, 2, 3, 4, 5]) {
      for (const maxEventsPerDay of [null, 1, 5, 2147483647]) {
        const input = {
          ...base,
          plannerPreferences,
          plannerHeaderType,
          maxEventsPerDay,
        };
        expect(preferencesSchema.parse(input)).toEqual(input);
        expect(initialPreferences(input, "es")).toEqual(input);
      }
    }
    expect(
      preferencesSchema.parse({ ...base, plannerPreferences: {} }),
    ).toEqual({ ...base, plannerPreferences: {} });
    for (const invalid of [
      { plannerPreferences: null },
      {
        plannerPreferences: { version: 1, grid: { columns: [column, column] } },
      },
      {
        plannerPreferences: {
          version: 1,
          grid: { columns: [{ ...column, sortIndex: 1 }] },
        },
      },
      ...[-1, 6, 1.5, null, "1"].map((plannerHeaderType) => ({
        plannerHeaderType,
      })),
      ...[0, -1, 1.5, 2147483648, "5"].map((maxEventsPerDay) => ({
        maxEventsPerDay,
      })),
    ])
      expect(preferencesSchema.safeParse({ ...base, ...invalid }).success).toBe(
        false,
      );
  });
  it("expands text and isolates RTL text without modifying placeholders", () => {
    const catalog = {
      greeting: "Hello {{name}}!",
      count_one: "{{count}} item",
      count_other: "{{count}} items",
    };
    expect(pseudoCatalog(catalog, "en-XA")).toEqual({
      greeting: "[Heelloo {{name}}!]",
      count_one: "[{{count}} iiteem]",
      count_other: "[{{count}} iiteems]",
    });
    expect(pseudoCatalog(catalog, "en-XB").greeting).toBe(
      "\u202b[Hello {{name}}!]\u202c",
    );
    expect(catalogIssues(catalog, pseudoCatalog(catalog, "en-XA"))).toEqual([]);
  });
  it("deduplicates trailing slashes while preserving search and hash", () => {
    expect(navigationTarget("/", "/")).toBeUndefined();
    expect(navigationTarget("/preferences/", "/preferences")).toBeUndefined();
    expect(
      navigationTarget("/preferences/?a=1#test", "/preferences?a=1#test"),
    ).toBeUndefined();
    expect(navigationTarget("/preferences#x", "/preferences#y")).toBe(
      "/preferences#x",
    );
  });
  it.each([
    "https://example.invalid",
    "//example.invalid",
    "/\\example.invalid",
    "/bad path",
  ])("rejects external or ambiguous path %s", (path) => {
    expect(() => navigationTarget(path, "/")).toThrow("invalid_navigation");
  });
});
