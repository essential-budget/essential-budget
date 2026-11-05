import { budgetNameSchema } from "./budgets.js";

/** Retained visible-name feedback; mutation authority remains server-owned. */
export function budgetFormNameIssue(
  name: string,
  budgets: readonly Readonly<{ id: string; name: string }>[],
  currentId: string | null,
): "required" | "invalid" | "duplicate" | null {
  if (!name.trim()) return "required";
  const parsed = budgetNameSchema.safeParse(name);
  if (!parsed.success) return "invalid";
  const normalized = parsed.data.toLowerCase();
  return budgets.some(
    (budget) =>
      budget.id !== currentId && budget.name.toLowerCase() === normalized,
  )
    ? "duplicate"
    : null;
}
