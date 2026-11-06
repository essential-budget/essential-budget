import type { ChangeReadResult } from "./change-cursor.js";
import { z } from "zod";
import {
  accountListResultSchema,
  categoryListResultSchema,
  flowListResultSchema,
} from "./budget-contents.js";
import { budgetPermissionSchema } from "./budgets.js";
import { countSchema, uuidSchema } from "./primitives.js";

const entrySchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: budgetPermissionSchema,
    scopeRevision: countSchema,
    accounts: accountListResultSchema.shape.items.readonly(),
    categories: categoryListResultSchema.shape.items.readonly(),
    flows: flowListResultSchema.shape.items.readonly(),
    destination: z.enum(["accounts", "categories", "flows", "planner"]),
  })
  .readonly();
export type BudgetEntry = z.infer<typeof entrySchema>;

/** Independent reads can be combined only when their authority and revision agree. */
export function combineBudgetContents(
  target: string,
  accountInput: unknown,
  categoryInput: unknown,
  flowInput: unknown,
): BudgetEntry | null {
  const budgetId = uuidSchema.parse(target);
  const accounts = accountListResultSchema.parse(accountInput);
  const categories = categoryListResultSchema.parse(categoryInput);
  const flows = flowListResultSchema.parse(flowInput);
  if (
    [accounts, categories, flows].some(
      (value) =>
        value.budgetId !== budgetId ||
        value.permission !== accounts.permission ||
        value.scopeRevision !== accounts.scopeRevision,
    )
  )
    return null;
  return entrySchema.parse({
    budgetId,
    permission: accounts.permission,
    scopeRevision: accounts.scopeRevision,
    accounts: accounts.items,
    categories: categories.items,
    flows: flows.items,
    destination:
      accounts.items.length === 0
        ? "accounts"
        : categories.items.length === 0
          ? "categories"
          : flows.items.length === 0
            ? "flows"
            : "planner",
  });
}

/** Missing event history can hide a restore; reestablish the complete entry baseline. */
export function budgetEntryNeedsReload(cursor: ChangeReadResult): boolean {
  return (
    cursor.state === "resync" ||
    cursor.changes.some(
      (change) =>
        change.entityKind === "restore" ||
        (change.entityKind === "budget" && change.operation === "invalidate"),
    )
  );
}
