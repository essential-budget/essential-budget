import type { TranslationOf } from "./localization.js";

export const settingsEn = {
  title: "Settings",
  timezone: "Timezone",
  timezoneDescription:
    "Set your timezone to ensure dates and times display correctly",
  timezoneUTC: "UTC",
  timezoneEastern: "Eastern Time (ET)",
  timezoneCentral: "Central Time (CT)",
  timezoneMountain: "Mountain Time (MT)",
  timezoneArizona: "Arizona Time (MST - no DST)",
  timezonePacific: "Pacific Time (PT)",
  timezoneAlaska: "Alaska Time (AKT)",
  timezoneHawaii: "Hawaii Time (HST)",
  timezoneLondon: "London (GMT/BST)",
  timezoneParis: "Paris (CET/CEST)",
  timezoneTokyo: "Tokyo (JST)",
  timezoneSydney: "Sydney (AEDT/AEST)",
  timezoneUnavailable:
    "Connect to an account that supports timezone changes to update this setting.",
  timezonePending:
    "The change to {{timezone}} has not been confirmed. Retry this exact change before choosing another timezone.",
  timezoneRetry: "Retry timezone change",
  timezoneRecovery:
    "Pending changes could not be read or cleared. Check recovery before saving again.",
  timezoneRecover: "Check pending changes",
  timezoneRefresh:
    "Refresh current account settings before making another change.",
  timezoneRefreshRetry: "Refresh account settings",
  timezoneConflict:
    "Account settings changed while you were editing. The current timezone is {{timezone}}. Review it before saving your selection again.",
  timezoneReview: "Keep my selection and review current settings",
  timezoneSaved: "Timezone saved.",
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
  timezone: "Zona horaria",
  timezoneDescription:
    "Configura tu zona horaria para que las fechas y horas se muestren correctamente",
  timezoneUTC: "UTC",
  timezoneEastern: "Hora del este (ET)",
  timezoneCentral: "Hora central (CT)",
  timezoneMountain: "Hora de la montaña (MT)",
  timezoneArizona: "Hora de Arizona (MST - sin horario de verano)",
  timezonePacific: "Hora del Pacífico (PT)",
  timezoneAlaska: "Hora de Alaska (AKT)",
  timezoneHawaii: "Hora de Hawái (HST)",
  timezoneLondon: "Londres (GMT/BST)",
  timezoneParis: "París (CET/CEST)",
  timezoneTokyo: "Tokio (JST)",
  timezoneSydney: "Sídney (AEDT/AEST)",
  timezoneUnavailable:
    "Conéctate a una cuenta que permita cambiar la zona horaria para actualizar este ajuste.",
  timezonePending:
    "El cambio a {{timezone}} no se ha confirmado. Reintenta este mismo cambio antes de elegir otra zona horaria.",
  timezoneRetry: "Reintentar cambio de zona horaria",
  timezoneRecovery:
    "No se pudieron leer o borrar los cambios pendientes. Comprueba la recuperación antes de volver a guardar.",
  timezoneRecover: "Comprobar cambios pendientes",
  timezoneRefresh:
    "Actualiza los ajustes actuales de la cuenta antes de realizar otro cambio.",
  timezoneRefreshRetry: "Actualizar ajustes de la cuenta",
  timezoneConflict:
    "Los ajustes de la cuenta cambiaron mientras editabas. La zona horaria actual es {{timezone}}. Revísala antes de volver a guardar tu selección.",
  timezoneReview: "Conservar mi selección y revisar los ajustes actuales",
  timezoneSaved: "Zona horaria guardada.",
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
