import type { z } from "zod";
import { preferenceKey, uuidSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

/** Atomic per-request storage preserves other tabs and isolates every financial scope. */
export function createBrowserFinancialJournal<
  Command extends { requestId: string; budgetId: string },
>(input: {
  storage: Storage;
  scope: Parameters<typeof preferenceKey>[0];
  budgetId: string;
  kind: "flow" | "occurrence";
  schema: z.ZodType<Command>;
}) {
  const { storage } = input;
  const budgetId = uuidSchema.parse(input.budgetId);
  const prefix = `essential-budget:${input.kind}-mutation:v1:${preferenceKey(input.scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = input.schema.parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read(): Command[] {
      const commands: Command[] = [];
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
    put(value: Command): void {
      const command = validate(value);
      const key = prefix + command.requestId;
      const serialized = JSON.stringify(command);
      if (new TextEncoder().encode(serialized).byteLength > 8 * 1024 * 1024)
        throw platformError("invalid_input");
      const existing = storage.getItem(key);
      if (existing !== null && existing !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId: string): void {
      storage.removeItem(prefix + uuidSchema.parse(requestId));
    },
  };
}
