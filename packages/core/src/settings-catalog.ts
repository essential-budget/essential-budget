import type { TranslationOf } from "./localization.js";

export const settingsEn = {
  title: "Settings",
  dateFormat: "Date Format",
  dateFormatDescription:
    "Choose how dates are displayed throughout the app. All formats use your selected regional format.",
  dateFormatShort: "Short ({{date}})",
  dateFormatMedium: "Medium ({{date}})",
  dateFormatLong: "Long ({{date}})",
  accessibility: "Accessibility",
  textSize: "Text Size: {{percent}}%",
  textSizeDescription: "Adjust text size for better readability",
  themeVariant: "Theme Variant",
  themeDescription:
    "Each theme has a light and dark variant. Themes can be applied per budget when creating or editing a budget.",
  lightMode: "Light Mode",
  darkMode: "Dark Mode",
  switchVariant: "Switch between light and dark variants",
  followDevice: "Use device appearance",
  languageDescription:
    "Choose the language and regional format used throughout the app.",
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
  title: "Ajustes",
  dateFormat: "Formato de fecha",
  dateFormatDescription:
    "Elige cómo se muestran las fechas en toda la aplicación. Todos los estilos usan el formato regional seleccionado.",
  dateFormatShort: "Corto ({{date}})",
  dateFormatMedium: "Medio ({{date}})",
  dateFormatLong: "Largo ({{date}})",
  accessibility: "Accesibilidad",
  textSize: "Tamaño del texto: {{percent}}%",
  textSizeDescription: "Ajusta el tamaño del texto para mejorar la legibilidad",
  themeVariant: "Variante del tema",
  themeDescription:
    "Cada tema tiene una variante clara y una oscura. Puedes aplicar un tema a cada presupuesto al crearlo o editarlo.",
  lightMode: "Modo claro",
  darkMode: "Modo oscuro",
  switchVariant: "Cambia entre las variantes clara y oscura",
  followDevice: "Usar la apariencia del dispositivo",
  languageDescription:
    "Elige el idioma y el formato regional que se usan en toda la aplicación.",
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
