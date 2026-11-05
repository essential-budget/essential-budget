import type { BudgetCommand } from "./budgets.js";
import type { BudgetSummary } from "./bootstrap.js";
import type { BudgetRecords } from "./budget-reconciliation.js";

export type BudgetPending = Readonly<{
  command: BudgetCommand;
  status: "saving" | "uncertain";
}>;
export type BudgetViewRow = Readonly<
  BudgetSummary & {
    pending: "saving" | "uncertain" | null;
  }
>;

/** Presentation layers never become confirmed row versions or permissions. */
export function optimisticBudgetRows(
  confirmed: BudgetRecords,
  pending: readonly BudgetPending[],
): readonly BudgetViewRow[] {
  const rows = new Map<string, BudgetViewRow>(
    confirmed.rows.map((row) => [row.id, { ...row, pending: null }]),
  );
  for (const { command, status } of pending) {
    if (
      command.command === "budget.create" ||
      command.command === "budget.sample"
    ) {
      const id = `pending:${command.requestId}`;
      rows.set(id, {
        id,
        name: command.input.name,
        currency: command.input.currency,
        permission: "owner",
        version: 1,
        pending: status,
      });
    } else if (command.command === "budget.delete")
      rows.delete(command.budgetId);
    else {
      const previous = rows.get(command.budgetId);
      if (previous)
        rows.set(previous.id, {
          ...previous,
          name: command.patch.name ?? previous.name,
          currency: command.patch.currency ?? previous.currency,
          pending: status,
        });
    }
  }
  return Object.freeze([...rows.values()].map((row) => Object.freeze(row)));
}

export function budgetMutationResource(command: BudgetCommand): string {
  return command.command === "budget.create" ||
    command.command === "budget.sample"
    ? `create:${command.requestId}`
    : command.budgetId;
}
