import {
  budgetSharingModeCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type BudgetSharingModeCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface BudgetSharingModeJournal {
  read(): BudgetSharingModeCommand[];
  put(command: BudgetSharingModeCommand): void;
  remove(requestId: string): void;
}

/** Persist exact reviewed mode intent without emails, member lists or trusted counts. */
export function createBrowserBudgetSharingModeJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  target: string,
): BudgetSharingModeJournal {
  const budgetId = uuidSchema.parse(target);
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:budget-sharing-mode:v1:${preferenceKey(scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = budgetSharingModeCommandSchema.parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: BudgetSharingModeCommand[] = [];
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
