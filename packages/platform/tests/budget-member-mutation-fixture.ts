import { vi } from "vitest";
import {
  budgetEntitySchema,
  budgetMemberCommandSchema,
  type BudgetMembersResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createBudgetCollection } from "../src/budget-collection.js";
import { createBrowserBudgetMemberJournal } from "../src/budget-member-journal.js";
import { createBudgetMemberMutationSession } from "../src/budget-member-mutation-session.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberFixture, memberId as id } from "./budget-members-fixture.js";

export { id };
export const memberRole = budgetMemberCommandSchema.parse({
  command: "budget-member.role.set",
  requestId: id(1000),
  budgetId: id(20),
  userId: id(2),
  expectedVersion: 1,
  role: "edit",
});
export const memberLeave = budgetMemberCommandSchema.parse({
  command: "budget-member.leave",
  requestId: id(1001),
  budgetId: id(20),
});
export const memberContext: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
export const memberRoleReceipt = {
  command: "budget-member.role.set",
  requestId: id(1000),
  budgetId: id(20),
  actorId: id(1),
  userId: id(2),
  previousRole: "view",
  role: "edit",
  memberVersion: 2,
  scopeRevision: 2,
} as const;
export function memberMutationFixture(
  initialPermission: "owner" | "view" = "owner",
) {
  const lifetime = new AbortController(),
    storage = memoryStorage();
  const journal = createBrowserBudgetMemberJournal(
    storage,
    "a".repeat(20),
    memberContext,
    id(20),
  );
  const initial = memberFixture();
  let server: BudgetMembersResult = {
    ...initial,
    scopeRevision: 1,
    members: [
      { ...initial.members[0]!, role: initialPermission },
      {
        ...initial.members[1]!,
        userId: id(2),
        role: "view",
        version: 1,
        active: true,
      },
      { ...initial.members[0]!, userId: id(3) },
    ],
  };
  const entity = budgetEntitySchema.parse({
    id: id(20),
    name: "Synthetic sharing",
    currency: "USD",
    permission: initialPermission,
    version: 1,
    receiptsFirst: false,
    shareDetailsVisibleToAll: false,
    sharingMode: "shared",
    isAiGenerated: false,
    themeId: null,
    iconSetId: null,
    createdAt: "2026-01-02T03:04:05.678Z",
    updatedAt: "2026-01-02T03:04:05.678Z",
  });
  function list() {
    const actor = server.members.find((member) => member.userId === id(1));
    return {
      scopeRevision: 100,
      budgets: actor
        ? [
            {
              ...entity,
              permission: actor.role,
              version: server.budgetVersion,
              shareDetailsVisibleToAll: server.shareDetailsVisibleToAll,
            },
          ]
        : [],
    };
  }
  const data = {
    listBudgets: vi.fn<DataAdapter["listBudgets"]>(async () => list()),
    mutateBudget: vi.fn<DataAdapter["mutateBudget"]>(async () => {
      throw platformError("capability_unavailable");
    }),
    readBudgetMembers: vi.fn<DataAdapter["readBudgetMembers"]>(async () => {
      const actor = server.members.find((member) => member.userId === id(1));
      if (
        !actor ||
        (actor.role !== "owner" && !server.shareDetailsVisibleToAll)
      )
        throw platformError("denied");
      return structuredClone(server);
    }),
    mutateBudgetMember: vi.fn<DataAdapter["mutateBudgetMember"]>(async () => {
      throw platformError("transport_outcome_unknown");
    }),
  };
  const budgets = createBudgetCollection({
    context: memberContext,
    lifetime: lifetime.signal,
    data,
    initial: [
      {
        id: entity.id,
        name: entity.name,
        currency: entity.currency,
        version: 1,
        permission: initialPermission,
      },
    ],
    scopeRevision: 0,
  });
  const owner = createBudgetMemberMutationSession({
    context: memberContext,
    lifetime: lifetime.signal,
    budgetId: id(20),
    data,
    budgets,
    journal,
  });
  return {
    owner,
    budgets,
    data,
    lifetime,
    storage,
    journal,
    list,
    server: () => structuredClone(server),
    setServer: (next: BudgetMembersResult) => {
      server = structuredClone(next);
    },
    dispose() {
      owner.dispose();
      budgets.dispose();
      lifetime.abort();
    },
  };
}
