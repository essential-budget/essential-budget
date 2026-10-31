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
