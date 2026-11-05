import {
  accountCommandSchema,
  preferenceKey,
  uuidSchema,
  type AccountCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface AccountMutationJournal {
  read(): AccountCommand[];
  put(command: AccountCommand): void;
  remove(requestId: string): void;
}

/** Atomic per-request records isolate each instance, user and budget across tabs. */
export function createBrowserAccountJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
  target: string,
): AccountMutationJournal {
  const budgetId = uuidSchema.parse(target);
  const prefix = `essential-budget:account-mutation:v1:${preferenceKey(scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = accountCommandSchema.parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: AccountCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 16384) throw platformError("invalid_input");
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
      if (serialized.length > 16384) throw platformError("invalid_input");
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
