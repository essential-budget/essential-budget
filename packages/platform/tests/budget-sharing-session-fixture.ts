import { subscriptionRequestSchema } from "@essential-budget/core";
import { vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createBudgetSharingSession } from "../src/budget-sharing-session.js";
import { createReadBatches } from "../src/read-batches.js";
import {
  memberMutationFixture,
  memberContext,
} from "./budget-member-mutation-fixture.js";
import { sharingInvitationsFixture } from "./budget-sharing-invitations-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";

export function budgetSharingSessionFixture() {
  const f = memberMutationFixture();
  f.owner.dispose();
  let sharing = { ...sharingInvitationsFixture(), scopeRevision: 1 };
  const data = {
    ...f.data,
    setBudgetSharingMode: vi.fn<DataAdapter["setBudgetSharingMode"]>(
      async () => {
        throw platformError("transport_outcome_unknown");
      },
    ),
    readBudgetSharingInvitations: vi.fn<
      DataAdapter["readBudgetSharingInvitations"]
    >(async () => {
      const server = f.server(),
        actor = server.members.find(
          (row) => row.userId === memberContext.userId,
        );
      if (
        !actor ||
        (actor.role !== "owner" && !server.shareDetailsVisibleToAll)
      )
        throw platformError("denied");
      return {
        ...structuredClone(sharing),
        permission: actor.role,
        budgetVersion: server.budgetVersion,
        shareDetailsVisibleToAll: server.shareDetailsVisibleToAll,
      };
    }),
    issueBudgetInvitation: vi.fn<DataAdapter["issueBudgetInvitation"]>(
      async () => {
        throw platformError("transport_outcome_unknown");
      },
    ),
    setBudgetInvitationRole: vi.fn<DataAdapter["setBudgetInvitationRole"]>(
      async () => {
        throw platformError("transport_outcome_unknown");
      },
    ),
    bindBudgetInvitation: vi.fn<DataAdapter["bindBudgetInvitation"]>(
      async () => {
        throw platformError("transport_outcome_unknown");
      },
    ),
    cancelBudgetInvitation: vi.fn<DataAdapter["cancelBudgetInvitation"]>(
      async () => {
        throw platformError("transport_outcome_unknown");
      },
    ),
    readChanges: vi.fn<DataAdapter["readChanges"]>(
      async (_context, request) => ({
        ...subscriptionRequestSchema.parse(request),
        state: "changes",
        scopeRevision: sharing.scopeRevision,
        minimumRetainedRevision: 0,
        changes: [],
      }),
    ),
  };
  const scheduler = createReadBatches(),
    invalidated = vi.fn();
  const options = {
    context: { ...memberContext },
    lifetime: f.lifetime.signal,
    projectReference: "a".repeat(20),
    storage: f.storage,
    data,
    budgets: f.budgets,
    readBatches: scheduler,
    invalidated,
  };
  const session = createBudgetSharingSession(options);
  const owner = session.forBudget(id(20));
  function revision(value: number) {
    sharing = { ...sharing, scopeRevision: value };
    f.setServer({ ...f.server(), scopeRevision: value });
  }
  return {
    ...f,
    data,
    options,
    scheduler,
    invalidated,
    session,
    owner,
    revision,
    sharing: () => structuredClone(sharing),
    setSharing: (next: typeof sharing) => {
      sharing = structuredClone(next);
    },
    dispose() {
      session.dispose();
      f.dispose();
    },
  };
}
