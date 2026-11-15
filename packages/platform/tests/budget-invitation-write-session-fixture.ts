import { vi } from "vitest";
import type {
  BudgetInvitationWriteCommand,
  BudgetInvitationWriteReceipt,
  BudgetSharingInvitationsResult,
} from "@essential-budget/core";
import { createBudgetInvitationWriteSession } from "../src/budget-invitation-write-session.js";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
} from "../src/budget-invitation-write-journals.js";
import type { DataTransport } from "../src/data-adapter.js";
import { memberAdapter, memberId as id } from "./budget-members-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { sharingInvitationsFixture } from "./budget-sharing-invitations-fixture.js";
import {
  invitationIssueCommand,
  invitationIssueReceipt,
  invitationRoleCommand,
  invitationRoleReceipt,
} from "./budget-invitation-writes-fixture.js";

export const invitationWriteCases = [
  {
    kind: "issue" as const,
    command: invitationIssueCommand,
    receipt: invitationIssueReceipt,
    operation: "budget-invitation-issue.mutate",
  },
  {
    kind: "role" as const,
    command: invitationRoleCommand,
    receipt: invitationRoleReceipt,
    operation: "budget-invitation-role.mutate",
  },
];
export function invitationWriteSessionFixture(
  kind: "issue" | "role",
  recovered: readonly BudgetInvitationWriteCommand[] = [],
) {
  const selected = invitationWriteCases.find((row) => row.kind === kind)!;
  let current: BudgetSharingInvitationsResult = {
    ...sharingInvitationsFixture(),
    scopeRevision: 0,
    ...(kind === "issue" ? { invitations: [] } : {}),
  };
  function after(
    receipt: BudgetInvitationWriteReceipt,
  ): BudgetSharingInvitationsResult {
    const row = {
      ...sharingInvitationsFixture().invitations[0]!,
      id: receipt.invitationId,
      role: receipt.role,
      version: receipt.invitationVersion,
      ...(receipt.command === "budget-invitation.issue"
        ? {
            recipientId: receipt.recipientId,
            recipientEmail: receipt.email,
            createdAt: receipt.createdAt,
            expiresAt: receipt.expiresAt,
          }
        : {}),
    };
    return {
      ...current,
      scopeRevision: receipt.scopeRevision,
      invitations: [row],
    };
  }
  const f = memberAdapter(async (call) => {
    call.dispatched();
    if (call.operation === "budget-sharing-invitations.read") return current;
    current = after(selected.receipt);
    return selected.receipt;
  });
  const storage = memoryStorage(),
    context = { ...f.context },
    lifetime = new AbortController();
  const journals = {
    issue: createBrowserBudgetInvitationIssueJournal(
      storage,
      "a".repeat(20),
      context,
      id(20),
    ),
    role: createBrowserBudgetInvitationRoleJournal(
      storage,
      "a".repeat(20),
      context,
      id(20),
    ),
  };
  for (const command of recovered) {
    if (command.command === "budget-invitation.issue")
      journals.issue.put(command);
    else journals.role.put(command);
  }
  const owner = createBudgetInvitationWriteSession({
    context,
    lifetime: lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journals,
  });
  const journal = kind === "issue" ? journals.issue : journals.role;
  return {
    ...f,
    ...selected,
    context,
    lifetime,
    storage,
    journals,
    journal,
    owner,
    after,
    getCurrent: () => current,
    setCurrent: (value: BudgetSharingInvitationsResult) => {
      current = value;
    },
    respond: (execute: DataTransport["execute"]) =>
      f.transport.execute.mockImplementation((call) => {
        call.dispatched();
        return execute(call);
      }),
    dispose: () => {
      owner.dispose();
      f.scope.clear();
    },
    watch: () => {
      const listener = vi.fn();
      owner.subscribe(listener);
      return listener;
    },
  };
}
