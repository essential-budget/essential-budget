import type { TranslationOf } from "./localization.js";

export const settingsEn = {
  notifications: "Notifications",
  notificationsDescription: "Manage how you receive updates and reminders.",
  notificationsUnavailable:
    "Notification settings are not available in this version.",
  notificationSettings: "Notification settings",
  privacyBlocking: "Privacy & Blocking",
  privacyDescription: "Manage blocked users and sharing privacy.",
  privacyUnavailable:
    "Privacy and blocking settings are not available in this version.",
  linkedAccounts: "Linked Accounts",
  linkedAccountsDescription:
    "Connect your bank accounts to import transactions.",
  linkedAccountsUnavailable:
    "Bank connections are not available in this version.",
  connectBank: "Connect a bank",
  support: "Support & Feedback",
  supportDescription: "Review a problem report before sharing it.",
  supportUnavailable: "Problem reporting is not available in this version.",
  reportProblem: "Report a problem",
  clearLocalData: "Clear Local Data",
  clearLocalDataDescription:
    "Restore default display preferences for this profile on this device.",
  resetDevicePreferences: "Reset device preferences",
  resetPreferences: "Reset preferences",
  devicePreferencesReset: "Device preferences reset.",
  resetPreferencesReview:
    "Reset language, regional format, appearance, text size, date style, and saved views for this profile on this device?",
  resetPreferencesPreserved:
    "Account data, timezone, sign-in, pending changes, backups, recovery information, and offline app files will be kept. Other profiles and devices will not change.",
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
  notifications: "Notificaciones",
  notificationsDescription: "Gestiona cómo recibes novedades y recordatorios.",
  notificationsUnavailable:
    "Los ajustes de notificaciones no están disponibles en esta versión.",
  notificationSettings: "Ajustes de notificaciones",
  privacyBlocking: "Privacidad y bloqueo",
  privacyDescription:
    "Gestiona los usuarios bloqueados y la privacidad al compartir.",
  privacyUnavailable:
    "Los ajustes de privacidad y bloqueo no están disponibles en esta versión.",
  linkedAccounts: "Cuentas vinculadas",
  linkedAccountsDescription:
    "Conecta tus cuentas bancarias para importar transacciones.",
  linkedAccountsUnavailable:
    "Las conexiones bancarias no están disponibles en esta versión.",
  connectBank: "Conectar un banco",
  support: "Ayuda y comentarios",
  supportDescription: "Revisa un informe de problemas antes de compartirlo.",
  supportUnavailable:
    "Los informes de problemas no están disponibles en esta versión.",
  reportProblem: "Informar de un problema",
  clearLocalData: "Borrar datos locales",
  clearLocalDataDescription:
    "Restablece las preferencias de visualización predeterminadas de este perfil en este dispositivo.",
  resetDevicePreferences: "Restablecer preferencias del dispositivo",
  resetPreferences: "Restablecer preferencias",
  devicePreferencesReset: "Preferencias del dispositivo restablecidas.",
  resetPreferencesReview:
    "¿Quieres restablecer el idioma, el formato regional, la apariencia, el tamaño del texto, el estilo de fecha y las vistas guardadas de este perfil en este dispositivo?",
  resetPreferencesPreserved:
    "Se conservarán los datos de la cuenta, la zona horaria, la sesión, los cambios pendientes, las copias de seguridad, la información de recuperación y los archivos de la aplicación sin conexión. Los demás perfiles y dispositivos no cambiarán.",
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
