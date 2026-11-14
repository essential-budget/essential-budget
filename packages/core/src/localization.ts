import { savedChartPreferencesSchema } from "./chart-preferences.js";
import { gridLayoutsSchema } from "./grid-preferences.js";
import { z } from "zod";
import { dateStyleSchema } from "./dates.js";
import {
  fontScaleSchema,
  budgetDestinationSchema,
} from "./display-preferences.js";
import {
  savedPlannerPreferencesSchema,
  plannerHeaderTypeSchema,
  plannerMaxEventsSchema,
} from "./planner-preferences.js";

export const uiErrorCodeSchema = z.enum([
  "unexpected",
  "timeout",
  "preferences_load",
  "preferences_save",
  "translation_load",
  "invalid_input",
]);
export class UiError extends Error {
  constructor(readonly code: z.infer<typeof uiErrorCodeSchema>) {
    super(code);
  }
}

export const languageSchema = z.enum(["en", "es"]);
export type Language = z.infer<typeof languageSchema>;
export const formatLocaleSchema = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      new Intl.NumberFormat(value);
      return true;
    } catch {
      return false;
    }
  });

export const preferencesSchema = z.strictObject({
  language: languageSchema,
  formatLocale: formatLocaleSchema,
  theme: z.enum(["system", "light", "dark"]),
  fontScale: fontScaleSchema.optional(),
  dateFormat: dateStyleSchema.optional(),
  budgetDestination: budgetDestinationSchema.optional(),
  gridLayouts: gridLayoutsSchema.optional(),
  plannerPreferences: savedPlannerPreferencesSchema.optional(),
  chartPreferences: savedChartPreferencesSchema.optional(),
  plannerHeaderType: plannerHeaderTypeSchema.optional(),
  maxEventsPerDay: plannerMaxEventsSchema.optional(),
});
export type Preferences = z.infer<typeof preferencesSchema>;

/** Explicit device capture includes effective defaults without changing stored choices. */
export function captureDevicePreferences(input: unknown) {
  const preferences = preferencesSchema.parse(input);
  return {
    ...preferences,
    dateFormat: preferences.dateFormat ?? "short",
    budgetDestination: preferences.budgetDestination ?? {
      kind: "planner" as const,
    },
    plannerPreferences: preferences.plannerPreferences ?? {},
    chartPreferences: preferences.chartPreferences ?? {},
    plannerHeaderType: preferences.plannerHeaderType ?? 1,
    maxEventsPerDay:
      preferences.maxEventsPerDay === undefined
        ? 5
        : preferences.maxEventsPerDay,
  };
}

export const preferenceScopeSchema = z.strictObject({
  instance: z.string().min(1).max(2048),
  user: z.string().min(1).max(128),
});
export type PreferenceScope = z.infer<typeof preferenceScopeSchema>;

export function preferenceKey(input: PreferenceScope): string {
  const scope = preferenceScopeSchema.parse(input);
  return `preferences:v1:${encodeURIComponent(scope.instance)}:${encodeURIComponent(scope.user)}`;
}

export function initialPreferences(
  stored: unknown,
  browserLanguage: string,
): Preferences {
  const parsed = preferencesSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  const spanish = /^es(?:-|$)/i.test(browserLanguage);
  return {
    language: spanish ? "es" : "en",
    formatLocale: spanish ? "es-ES" : "en-US",
    theme: "system",
  };
}

/** A device reset retains only its trusted scope's language, locale and appearance seed. */
export function devicePreferenceDefaults(
  seed: unknown,
  browserLanguage: string,
): Preferences {
  const base =
    seed === undefined
      ? initialPreferences(undefined, browserLanguage)
      : preferencesSchema.parse(seed);
  return {
    language: base.language,
    formatLocale: base.formatLocale,
    theme: base.theme,
  };
}

export type Catalog = Readonly<Record<string, string>>;
export type TranslationOf<T extends Catalog> = { [K in keyof T]: string };

export function catalogIssues(
  reference: Catalog,
  translated: Catalog,
): string[] {
  const issues: string[] = [];
  for (const key of new Set([
    ...Object.keys(reference),
    ...Object.keys(translated),
  ])) {
    const source = reference[key];
    const target = translated[key];
    if (!source || !target) {
      issues.push(`missing:${key}`);
      continue;
    }
    const tokens = (value: string) =>
      [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)]
        .map((match) => match[1])
        .sort()
        .join(",");
    if (tokens(source) !== tokens(target)) issues.push(`interpolation:${key}`);
    if (key.endsWith("_one") && !translated[`${key.slice(0, -4)}_other`])
      issues.push(`plural:${key}`);
  }
  return issues;
}

export type PreviewLocale = "en-XA" | "en-XB";
export function previewLocale(
  value: unknown,
  development: boolean,
): PreviewLocale | undefined {
  return development && (value === "en-XA" || value === "en-XB")
    ? value
    : undefined;
}

export function pseudoCatalog(
  catalog: Catalog,
  locale: PreviewLocale,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(catalog).map(([key, value]) => [
      key,
      locale === "en-XB"
        ? `\u202b[${value}]\u202c`
        : `[${value
            .split(/(\{\{.*?\}\})/g)
            .map((part) =>
              part.startsWith("{{")
                ? part
                : part.replaceAll(/[aeiou]/gi, "$&$&"),
            )
            .join("")}]`,
    ]),
  );
}

/** Internal navigation accepts only absolute application paths. */
export function navigationTarget(
  target: string,
  current: string,
): string | undefined {
  if (
    !target.startsWith("/") ||
    target.startsWith("//") ||
    /[\\\s]/.test(target)
  )
    throw new Error("invalid_navigation");
  const normalize = (path: string) => path.replace(/\/+([?#]|$)/, "$1") || "/";
  return normalize(target) === normalize(current) ? undefined : target;
}
