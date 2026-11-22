import { vi } from "vitest";
import {
  pendingBudgetInvitationsResultSchema,
  type BudgetInvitationResponseCommand,
  type PendingBudgetInvitationsResult,
} from "@essential-budget/core";
import { createBudgetInvitationResponseSession } from "../src/budget-invitation-response-session.js";
import type { DataTransport } from "../src/data-adapter.js";
import { memberAdapter, memberId as id } from "./budget-members-fixture.js";
import {
  responseCommand,
  responseReceipt,
} from "./budget-invitation-response-fixture.js";

export const responseInboxFixture = () =>
  pendingBudgetInvitationsResultSchema.parse({
    actorId: id(1),
    scopeRevision: 0,
    invitations: [
      {
        id: responseCommand.invitationId,
        budgetId: responseCommand.budgetId,
        budgetName: "Synthetic response offer",
        inviterId: id(4),
        inviterEmail: null,
        role: responseCommand.expectedRole,
        version: responseCommand.expectedVersion,
        createdAt: "2026-11-14T12:00:00.000Z",
        expiresAt: null,
      },
    ],
  });
export function responseSessionFixture(
  recovered: readonly BudgetInvitationResponseCommand[] = [],
) {
  const records = new Map(recovered.map((entry) => [entry.requestId, entry]));
  const journal = {
    read: vi.fn(() => [...records.values()]),
    put: vi.fn((entry: BudgetInvitationResponseCommand) => {
      records.set(entry.requestId, entry);
    }),
    remove: vi.fn((requestId: string) => {
      records.delete(requestId);
    }),
  };
  let current = responseInboxFixture();
  const f = memberAdapter(async (call) => {
    call.dispatched();
    if (call.operation === "pending-budget-invitations.read") return current;
    current = {
      ...current,
      scopeRevision: responseReceipt.scopeRevision,
      invitations: [],
    };
    return responseReceipt;
  });
  const context = { ...f.context },
    lifetime = new AbortController();
  const options = {
    context,
    lifetime: lifetime.signal,
    data: {
      readPendingBudgetInvitations: f.data.readPendingBudgetInvitations,
      respondBudgetInvitation: f.data.respondBudgetInvitation,
    },
    journal,
  };
  const owner = createBudgetInvitationResponseSession(options);
  return {
    ...f,
    context,
    lifetime,
    journal,
    records,
    options,
    owner,
    setCurrent(value: PendingBudgetInvitationsResult) {
      current = value;
    },
    getCurrent: () => current,
    respond(execute: DataTransport["execute"]) {
      f.transport.execute.mockImplementation((call) => {
        call.dispatched();
        return execute(call);
      });
    },
    dispose() {
      owner.dispose();
      f.scope.clear();
    },
  };
}
