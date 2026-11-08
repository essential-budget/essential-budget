import { describe, expect, it } from "vitest";
import {
  catalogIssues,
  initialPreferences,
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
