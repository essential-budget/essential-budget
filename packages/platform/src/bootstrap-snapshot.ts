import { bootstrapSchema, type Bootstrap } from "@essential-budget/core";

/** Copy untrusted hydration before retaining a shared, immutable snapshot. */
export function bootstrapSnapshot(input: unknown): Readonly<Bootstrap> {
  const value = bootstrapSchema.parse(input);
  if (value.state === "ready") {
    Object.freeze(value.user);
    Object.freeze(value.preferences);
    value.budgets.forEach((budget) => Object.freeze(budget));
    Object.freeze(value.budgets);
  }
  return Object.freeze(value);
}

/** Bootstrap preferences seed an account's display settings without a fallback RPC. */
export function bootstrapPreferences(
  input: Extract<Bootstrap, { state: "ready" }>,
) {
  return {
    language: input.preferences.language,
    formatLocale: input.preferences.formatLocale,
    theme:
      input.preferences.appearance === "device"
        ? ("system" as const)
        : input.preferences.appearance,
  };
}
