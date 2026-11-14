import {
  budgetMemberCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type BudgetMemberCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface BudgetMemberMutationJournal {
  read(): BudgetMemberCommand[];
  put(command: BudgetMemberCommand): void;
  remove(requestId: string): void;
}

/** Exact intent survives reloads without carrying member details or credentials. */
export function createBrowserBudgetMemberJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  target: string,
): BudgetMemberMutationJournal {
  const budgetId = uuidSchema.parse(target);
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:budget-member-mutation:v1:${preferenceKey(scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = budgetMemberCommandSchema.parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: BudgetMemberCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 4096) throw platformError("invalid_input");
        const command = validate(JSON.parse(raw));
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const command = validate(input);
      const key = prefix + command.requestId;
      const serialized = JSON.stringify(command);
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
