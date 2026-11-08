import {
  budgetCommandSchema,
  preferenceKey,
  type BudgetCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface BudgetMutationJournal {
  read(): BudgetCommand[];
  put(command: BudgetCommand): void;
  remove(requestId: string): void;
}

/** Each request has its own atomic key so concurrent tabs cannot replace a shared list. */
export function createBrowserBudgetJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
): BudgetMutationJournal {
  const prefix = `essential-budget:budget-mutation:v1:${preferenceKey(scope)}:`;
  return {
    read() {
      const commands: BudgetCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 16384) throw platformError("invalid_input");
        const command = budgetCommandSchema.parse(JSON.parse(raw));
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const command = budgetCommandSchema.parse(input);
      const key = prefix + command.requestId;
      const serialized = JSON.stringify(command);
      const existing = storage.getItem(key);
      if (existing !== null && existing !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId) {
      storage.removeItem(prefix + requestId);
    },
  };
}
