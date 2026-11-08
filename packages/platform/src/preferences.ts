import {
  preferenceKey,
  preferencesSchema,
  type PreferenceScope,
  type Preferences,
} from "@essential-budget/core";

/** Injected at bootstrap; platform adapters own access to browser or native storage. */
interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface PreferenceStore {
  read(): unknown;
  write(value: Preferences): void;
}
export function createPreferenceStore(
  storage: PreferenceStorage,
  scope: PreferenceScope,
): PreferenceStore {
  const key = preferenceKey(scope);
  return {
    read: () => {
      const value = storage.getItem(key);
      return value === null ? undefined : (JSON.parse(value) as unknown);
    },
    write: (value) =>
      storage.setItem(key, JSON.stringify(preferencesSchema.parse(value))),
  };
}
