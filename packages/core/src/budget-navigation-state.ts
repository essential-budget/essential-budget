import {
  budgetNavigationSchema,
  budgetNavigationReceiptSchema,
  matchesBudgetNavigationReceipt,
  type BudgetNavigation,
  type BudgetNavigationCommand,
} from "./budget-navigation.js";
import { DomainError } from "./primitives.js";

export type BudgetNavigationState = Readonly<
  Omit<BudgetNavigation, "orderedBudgetIds"> & {
    orderedBudgetIds: readonly string[];
  }
>;
export type BudgetNavigationPending = Readonly<{
  command: BudgetNavigationCommand;
  status: "saving" | "uncertain";
  optimistic: boolean;
}>;

function freeze(state: BudgetNavigation): BudgetNavigationState {
  return Object.freeze({
    ...state,
    orderedBudgetIds: Object.freeze([...state.orderedBudgetIds]),
  });
}

/** Both versions are authoritative; older reads or replayed receipts cannot rewind them. */
export function applyBudgetNavigationRead(
  current: BudgetNavigationState | null,
  input: unknown,
): BudgetNavigationState {
  const next = budgetNavigationSchema.parse(input);
  if (
    current &&
    (next.scopeRevision < current.scopeRevision ||
      next.version < current.version)
  )
    return current;
  return freeze(next);
}

export function applyBudgetNavigationReceipt(
  current: BudgetNavigationState | null,
  command: BudgetNavigationCommand,
  input: unknown,
): BudgetNavigationState {
  if (!matchesBudgetNavigationReceipt(command, input))
    throw new DomainError("transport_outcome_unknown");
  const receipt = budgetNavigationReceiptSchema.parse(input);
  return applyBudgetNavigationRead(current, {
    selectedBudgetId: receipt.selectedBudgetId,
    orderedBudgetIds: receipt.orderedBudgetIds,
    version: receipt.version,
    scopeRevision: receipt.scopeRevision,
  });
}

/** A speculative selection/order never grants access or invents confirmed versions. */
export function optimisticBudgetNavigation(
  current: BudgetNavigationState | null,
  pending: readonly BudgetNavigationPending[],
): BudgetNavigationState | null {
  if (!current) return null;
  let result = current;
  for (const { command, optimistic } of pending) {
    if (!optimistic) continue;
    if (command.command === "budget.select") {
      if (
        command.budgetId === null ||
        current.orderedBudgetIds.includes(command.budgetId)
      )
        result = freeze({
          ...result,
          orderedBudgetIds: [...result.orderedBudgetIds],
          selectedBudgetId: command.budgetId,
        });
    } else if (
      command.orderedBudgetIds.length === current.orderedBudgetIds.length &&
      command.orderedBudgetIds.every((id) =>
        current.orderedBudgetIds.includes(id),
      )
    ) {
      result = freeze({
        ...result,
        orderedBudgetIds: command.orderedBudgetIds,
      });
    }
  }
  return result;
}
