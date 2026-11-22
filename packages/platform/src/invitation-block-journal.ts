import {
  invitationBlockCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type InvitationBlockCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface InvitationBlockJournal {
  read(): InvitationBlockCommand[];
  put(command: InvitationBlockCommand): void;
  remove(requestId: string): void;
}

/** Persist exact personal intent without email, tokens or another person's list. */
export function createBrowserInvitationBlockJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
): InvitationBlockJournal {
  const scope = hostedPreferenceScope(projectReference, context);
  const actorId = context.userId;
  const prefix = `essential-budget:invitation-block:v1:${preferenceKey(scope)}:`;
  function validate(raw: unknown) {
    const command = invitationBlockCommandSchema.parse(raw);
    if (command.blockedUserId === actorId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: InvitationBlockCommand[] = [];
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
