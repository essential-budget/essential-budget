import {
  hostedPreferenceScope,
  preferenceKey,
  sessionContextSchema,
  uuidSchema,
  type SessionContext,
} from "@essential-budget/core";
import { createBrowserBudgetSharingModeJournal } from "./budget-sharing-mode-journal.js";
import { createBrowserBudgetMemberJournal } from "./budget-member-journal.js";
import { createBrowserBudgetInvitationCancelJournal } from "./budget-invitation-cancel-journal.js";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
  createBrowserBudgetInvitationBindJournal,
} from "./budget-invitation-write-journals.js";

/** Discover only this account's durable sharing intent, including budgets no longer visible. */
export function createBrowserBudgetSharingRecovery(
  input: Storage,
  projectReference: string,
  rawContext: SessionContext,
) {
  const context = Object.freeze(sessionContextSchema.parse(rawContext));
  const namespace = preferenceKey(
    hostedPreferenceScope(projectReference, context),
  );
  const storage = Object.freeze({
    get length() {
      return input.length;
    },
    key: input.key.bind(input),
    getItem: input.getItem.bind(input),
    setItem: input.setItem.bind(input),
    removeItem: input.removeItem.bind(input),
    clear: input.clear.bind(input),
  });
  const sources = [
    ["budget-member-mutation", createBrowserBudgetMemberJournal],
    ["budget-sharing-mode", createBrowserBudgetSharingModeJournal],
    ["budget-invitation-issue", createBrowserBudgetInvitationIssueJournal],
    ["budget-invitation-role", createBrowserBudgetInvitationRoleJournal],
    ["budget-invitation-bind", createBrowserBudgetInvitationBindJournal],
    ["budget-invitation-cancel", createBrowserBudgetInvitationCancelJournal],
  ] as const;
  return Object.freeze({
    read() {
      const budgets = new Map<
        string,
        { budgetId: string; requests: number; recoveryError: boolean }
      >();
      let recoveryError = false;
      for (const [kind, journal] of sources) {
        const prefix = `essential-budget:${kind}:v1:${namespace}:`,
          candidates = new Set<string>();
        try {
          const keys: string[] = [];
          for (let index = 0; index < storage.length; index++) {
            const key = storage.key(index);
            if (key?.startsWith(prefix)) keys.push(key);
          }
          for (const key of keys) {
            const parts = key.slice(prefix.length).split(":"),
              budget = uuidSchema.safeParse(parts[0]),
              request = uuidSchema.safeParse(parts[1]);
            if (parts.length !== 2 || !budget.success || !request.success) {
              recoveryError = true;
              continue;
            }
            candidates.add(budget.data);
          }
        } catch {
          recoveryError = true;
        }
        for (const budgetId of candidates) {
          const result = budgets.get(budgetId) ?? {
            budgetId,
            requests: 0,
            recoveryError: false,
          };
          try {
            // Existing journals validate exact command kind, budget, request ID,
            // key identity and size. Discovery never trusts a storage key alone.
            result.requests += journal(
              storage,
              projectReference,
              context,
              budgetId,
            ).read().length;
          } catch {
            result.recoveryError = true;
            recoveryError = true;
          }
          if (result.requests > 0 || result.recoveryError)
            budgets.set(budgetId, result);
        }
      }
      return Object.freeze({
        budgets: Object.freeze(
          [...budgets.values()]
            .sort((left, right) => left.budgetId.localeCompare(right.budgetId))
            .map((value) => Object.freeze(value)),
        ),
        recoveryError,
      });
    },
  });
}
