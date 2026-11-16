import {
  budgetSharingModeCommandSchema,
  type BudgetSharingModeCommand,
} from "./budget-sharing-mode.js";
import { budgetSharingModeReviewSchema } from "./budget-sharing-mode-review.js";

/** A new write must use the exact budget and clocks presented for review. */
export function matchesBudgetSharingModeReview(
  input: unknown,
  current: unknown,
): boolean {
  const command = budgetSharingModeCommandSchema.safeParse(input),
    review = budgetSharingModeReviewSchema.safeParse(current);
  return (
    command.success &&
    review.success &&
    command.data.budgetId === review.data.budgetId &&
    command.data.expectedVersion === review.data.expectedVersion &&
    command.data.expectedScopeRevision === review.data.expectedScopeRevision
  );
}

/** Presentation only; callers omit uncertain or historical commands. */
export function optimisticBudgetSharingMode(
  input: unknown,
  pending: BudgetSharingModeCommand | null,
) {
  if (input === null) return null;
  const review = budgetSharingModeReviewSchema.parse(input);
  if (pending === null) return review.currentMode;
  const command = budgetSharingModeCommandSchema.parse(pending);
  return matchesBudgetSharingModeReview(command, review)
    ? command.mode
    : review.currentMode;
}
