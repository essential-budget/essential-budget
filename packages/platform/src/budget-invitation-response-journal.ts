import {
  budgetInvitationResponseCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type BudgetInvitationResponseCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface BudgetInvitationResponseJournal {
  read(): BudgetInvitationResponseCommand[];
  put(command: BudgetInvitationResponseCommand): void;
  remove(requestId: string): void;
}

/** Persist exact recipient consent without issuer identity, tokens, receipts or block rows. */
export function createBrowserBudgetInvitationResponseJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
): BudgetInvitationResponseJournal {
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:budget-invitation-response:v1:${preferenceKey(scope)}:`;
  return {
    read() {
      const commands: BudgetInvitationResponseCommand[] = [];
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 4096) throw platformError("invalid_input");
        const command = budgetInvitationResponseCommandSchema.parse(
          JSON.parse(raw),
        );
        if (key !== prefix + command.requestId)
          throw platformError("invalid_input");
        commands.push(command);
      }
      return commands;
    },
    put(input) {
      const command = budgetInvitationResponseCommandSchema.parse(input);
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
