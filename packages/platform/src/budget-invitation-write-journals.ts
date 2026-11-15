import {
  budgetInvitationIssueCommandSchema,
  budgetInvitationRoleCommandSchema,
  budgetInvitationBindCommandSchema,
  hostedPreferenceScope,
  preferenceKey,
  uuidSchema,
  type BudgetInvitationIssueCommand,
  type BudgetInvitationRoleCommand,
  type BudgetInvitationBindCommand,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

interface Journal<C> {
  read(): C[];
  put(command: C): void;
  remove(requestId: string): void;
}
export type BudgetInvitationIssueJournal =
  Journal<BudgetInvitationIssueCommand>;
export type BudgetInvitationRoleJournal = Journal<BudgetInvitationRoleCommand>;
export type BudgetInvitationBindJournal = Journal<BudgetInvitationBindCommand>;

function createJournal<C extends { budgetId: string; requestId: string }>(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  target: string,
  kind: "issue" | "role" | "bind",
  parse: (raw: unknown) => C,
): Journal<C> {
  const budgetId = uuidSchema.parse(target);
  const scope = hostedPreferenceScope(projectReference, context);
  const prefix = `essential-budget:budget-invitation-${kind}:v1:${preferenceKey(scope)}:${budgetId}:`;
  function validate(raw: unknown) {
    const command = parse(raw);
    if (command.budgetId !== budgetId) throw platformError("invalid_input");
    return command;
  }
  return {
    read() {
      const commands: C[] = [],
        keys: string[] = [];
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
      const command = validate(input),
        key = prefix + command.requestId;
      const serialized = JSON.stringify(command),
        existing = storage.getItem(key);
      if (existing !== null && existing !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId) {
      storage.removeItem(prefix + uuidSchema.parse(requestId));
    },
  };
}

/** Retain normalized email/role intent without server identity, tokens or receipts. */
export function createBrowserBudgetInvitationIssueJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  budgetId: string,
): BudgetInvitationIssueJournal {
  return createJournal(
    storage,
    projectReference,
    context,
    budgetId,
    "issue",
    (raw) => budgetInvitationIssueCommandSchema.parse(raw),
  );
}
/** Retain the original expected invitation version for explicit retry or conflict review. */
export function createBrowserBudgetInvitationRoleJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  budgetId: string,
): BudgetInvitationRoleJournal {
  return createJournal(
    storage,
    projectReference,
    context,
    budgetId,
    "role",
    (raw) => budgetInvitationRoleCommandSchema.parse(raw),
  );
}

/** Retain the original expected invitation version for explicit identity binding and conflict review. */
export function createBrowserBudgetInvitationBindJournal(
  storage: Storage,
  projectReference: string,
  context: SessionContext,
  budgetId: string,
): BudgetInvitationBindJournal {
  return createJournal(
    storage,
    projectReference,
    context,
    budgetId,
    "bind",
    (raw) => budgetInvitationBindCommandSchema.parse(raw),
  );
}
