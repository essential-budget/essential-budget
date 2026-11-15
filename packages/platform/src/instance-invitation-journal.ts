import {
  instanceInvitationCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type InstanceInvitationCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface InstanceInvitationJournal {
  read(): InstanceInvitationCommand[];
  put(command: InstanceInvitationCommand): void;
  remove(requestId: string): void;
}

/** Retain exact digest or revoke intent; raw bearer capabilities never belong in recovery. */
export function createBrowserInstanceInvitationJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
): InstanceInvitationJournal {
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:instance-invitation:v1:${preferenceKey(scope)}:`;
  return {
    read() {
      const commands: InstanceInvitationCommand[] = [],
        keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 4096) throw platformError("invalid_input");
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          throw platformError("invalid_input");
        }
        const parsed = instanceInvitationCommandSchema.safeParse(value);
        if (!parsed.success) throw platformError("invalid_input");
        const command = parsed.data;
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const parsed = instanceInvitationCommandSchema.safeParse(input);
      if (!parsed.success) throw platformError("invalid_input");
      const command = parsed.data;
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
