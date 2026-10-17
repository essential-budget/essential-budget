// Features enter through this package; real adapters arrive in phases 02–04.
export { runtimeSchema, type Runtime } from "@essential-budget/core";
export {
  commonEn,
  commonEs,
  errorsEn,
  errorsEs,
  initialPreferences,
  preferencesSchema,
  preferenceKey,
  previewLocale,
  pseudoCatalog,
  navigationTarget,
  NumberUtils,
  DateUtils,
  DomainError,
  UiError,
  formatSchedulePattern,
  bootstrapSchema,
  type Bootstrap,
  plannerGroupingSchema,
  type ScheduleTiming,
  type PlannerGrouping,
  type Preferences,
  type PreferenceScope,
  type PreviewLocale,
} from "@essential-budget/core";
export { createPreferenceStore, type PreferenceStore } from "./preferences.js";
