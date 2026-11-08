import { preferenceKey } from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  budgetNavigationCommandSchema,
  type BudgetNavigationCommand,
} from "@essential-budget/core/budget-navigation";
import { platformError } from "@essential-budget/core/errors";

export interface BudgetNavigationJournal {
  read(): BudgetNavigationCommand[];
  put(command: BudgetNavigationCommand): void;
  remove(requestId: string): void;
}

/** Each atomic request key survives reload without replacing another tab's write. */
export function createBrowserBudgetNavigationJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
): BudgetNavigationJournal {
  const prefix = `essential-budget:budget-navigation:v1:${preferenceKey(scope)}:`;
  // Bound parsing of untrusted stored metadata; this is not a budget-count quota.
  const maximumLength = 4 * 1024 * 1024;
  return {
    read() {
      const keys: string[] = [];
      const commands: BudgetNavigationCommand[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > maximumLength) throw platformError("invalid_input");
        const command = budgetNavigationCommandSchema.parse(JSON.parse(raw));
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const command = budgetNavigationCommandSchema.parse(input);
      const key = prefix + command.requestId;
      const serialized = JSON.stringify(command);
      if (serialized.length > maximumLength)
        throw platformError("invalid_input");
      const existing = storage.getItem(key);
      if (existing !== null && existing !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId) {
      storage.removeItem(prefix + uuidSchema.parse(requestId));
    },
  };
}
