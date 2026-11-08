import {
  categoryCommandSchema,
  preferenceKey,
  uuidSchema,
  type CategoryCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface CategoryMutationJournal {
  read(): CategoryCommand[];
  put(command: CategoryCommand): void;
  remove(requestId: string): void;
}

/** Atomic per-request records isolate each instance, user and budget across tabs. */
export function createBrowserCategoryJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
  target: string,
): CategoryMutationJournal {
  const budgetId = uuidSchema.parse(target);
  const prefix = `essential-budget:category-mutation:v1:${preferenceKey(scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = categoryCommandSchema.parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: CategoryCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (new TextEncoder().encode(raw).byteLength > 8 * 1024 * 1024)
          throw platformError("invalid_input");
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
      if (new TextEncoder().encode(serialized).byteLength > 8 * 1024 * 1024)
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
