import type { TranslationOf } from "./localization.js";

export const settingsEn = {
  title: "Your preferences",
  introduction:
    "Choose the language, regional format, and appearance that work for you.",
  edit: "Edit preferences",
  language: "Interface language",
  formatLocale: "Number and date format",
  enUS: "English (United States)",
  esES: "Spanish (Spain)",
  theme: "Appearance",
  system: "Use device setting",
  light: "Light",
  dark: "Dark",
  saved: "Preferences saved.",
} as const;
export const settingsEs = {
  title: "Tus preferencias",
  introduction:
    "Elige el idioma, el formato regional y la apariencia que prefieras.",
  edit: "Editar preferencias",
  language: "Idioma de la interfaz",
  formatLocale: "Formato de números y fechas",
  enUS: "Inglés (Estados Unidos)",
  esES: "Español (España)",
  theme: "Apariencia",
  system: "Usar la configuración del dispositivo",
  light: "Claro",
  dark: "Oscuro",
  saved: "Preferencias guardadas.",
} satisfies TranslationOf<typeof settingsEn>;
