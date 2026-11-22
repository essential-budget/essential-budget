import { preferenceKey, type PreferenceScope } from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  timezoneCommandSchema,
  type TimezoneCommand,
} from "@essential-budget/core/timezone";
import { platformError } from "@essential-budget/core/errors";

export interface TimezoneJournal {
  read(): TimezoneCommand[];
  put(command: TimezoneCommand): void;
  remove(requestId: string): void;
}

/** Atomic request keys preserve each tab's exact account intent across reload. */
export function createBrowserTimezoneJournal(
  storage: Storage,
  scope: PreferenceScope,
): TimezoneJournal {
  const prefix = `essential-budget:timezone:v1:${preferenceKey(scope)}:`;
  return {
    read() {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      const commands: TimezoneCommand[] = [];
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        // A fixed command is small; bound untrusted JSON parsing before validation.
        if (raw.length > 8192) throw platformError("invalid_input");
        const command = timezoneCommandSchema.parse(JSON.parse(raw));
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(raw) {
      const command = timezoneCommandSchema.parse(raw);
      const key = prefix + command.requestId;
      const serialized = JSON.stringify(command);
      const previous = storage.getItem(key);
      if (previous !== null && previous !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId) {
      storage.removeItem(prefix + uuidSchema.parse(requestId));
    },
  };
}
