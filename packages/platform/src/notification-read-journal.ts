import {
  notificationReadCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type NotificationReadCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface NotificationReadJournal {
  read(): NotificationReadCommand[];
  put(command: NotificationReadCommand): void;
  remove(requestId: string): void;
}

/** Keep only exact original targets for explicit recovery, never notice payloads or credentials. */
export function createBrowserNotificationReadJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
): NotificationReadJournal {
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:notification-read:v1:${preferenceKey(scope)}:`;
  return {
    read() {
      const commands: NotificationReadCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        // One hundred ASCII ID/version pairs fit within this serialized input bound.
        if (raw.length > 16384) throw platformError("invalid_input");
        const command = notificationReadCommandSchema.parse(JSON.parse(raw));
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const command = notificationReadCommandSchema.parse(input);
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
