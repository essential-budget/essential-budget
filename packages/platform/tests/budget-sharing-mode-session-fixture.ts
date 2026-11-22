import { vi } from "vitest";
import {
  budgetEntitySchema,
  budgetMembersResultSchema,
  budgetSharingInvitationsResultSchema,
  budgetSharingModeCommandSchema,
  budgetSharingModeReceiptSchema,
  type BudgetMember,
  type BudgetSharingInvitation,
  type BudgetSharingModeCommand,
  type BudgetSharingModeReceipt,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetCollection } from "../src/budget-collection.js";
import { createBrowserBudgetSharingModeJournal } from "../src/budget-sharing-mode-journal.js";
import { createBudgetSharingModeSession } from "../src/budget-sharing-mode-session.js";
import type { DataAdapter } from "../src/data-adapter.js";
import type { ReadBatches } from "../src/read-batches.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";

export { id };
export const modeContext: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
export const modeCommand = budgetSharingModeCommandSchema.parse({
  command: "budget-sharing-mode.set",
  requestId: id(4700),
  budgetId: id(20),
  mode: "personal",
  expectedVersion: 1,
  expectedScopeRevision: 0,
});
const now = "2026-11-16T12:00:00.000Z";
export function modeSessionFixture(
  options: { storage?: Storage; readBatches?: ReadBatches } = {},
) {
  const storage = options.storage ?? memoryStorage(),
    lifetime = new AbortController();
  const budget = budgetEntitySchema.parse({
    id: id(20),
    name: "Synthetic mode",
    currency: "JPY",
    permission: "owner",
    sharingMode: "shared",
    version: 1,
    receiptsFirst: false,
    shareDetailsVisibleToAll: false,
    isAiGenerated: false,
    themeId: null,
    iconSetId: null,
    createdAt: now,
    updatedAt: now,
  });
  const member: BudgetMember = {
    userId: id(1),
    email: null,
    role: "owner",
    version: 1,
    createdAt: now,
    active: true,
  };
  const invitation: BudgetSharingInvitation = {
    id: id(500),
    recipientId: id(2),
    recipientEmail: null,
    inviterId: id(1),
    inviterEmail: null,
    role: "view",
    version: 1,
    createdAt: "2026-11-01T12:00:00.000Z",
    expiresAt: "2026-11-02T12:00:00.000Z",
  };
  const server: {
    budget: typeof budget;
    revision: number;
    personalRevision: number;
    members: BudgetMember[];
    invitations: BudgetSharingInvitation[];
    receipts: Map<string, BudgetSharingModeReceipt>;
  } = {
    budget,
    revision: 0,
    personalRevision: 100,
    members: [
      member,
      { ...member, userId: id(2), role: "view" },
      { ...member, userId: id(3), role: "edit" },
      { ...member, userId: id(4), active: false },
    ],
    invitations: [
      invitation,
      { ...invitation, id: id(501), role: "owner" },
      {
        ...invitation,
        id: id(502),
        role: "edit",
        recipientId: null,
        expiresAt: null,
      },
    ],
    receipts: new Map<string, BudgetSharingModeReceipt>(),
  };
  function roster() {
    if (
      server.budget.permission !== "owner" &&
      !server.budget.shareDetailsVisibleToAll
    )
      throw platformError("denied");
    return budgetMembersResultSchema.parse({
      budgetId: id(20),
      actorId: id(1),
      budgetVersion: server.budget.version,
      scopeRevision: server.revision,
      shareDetailsVisibleToAll: server.budget.shareDetailsVisibleToAll,
      members: server.members,
    });
  }
  function offers() {
    if (
      server.budget.permission !== "owner" &&
      !server.budget.shareDetailsVisibleToAll
    )
      throw platformError("denied");
    return budgetSharingInvitationsResultSchema.parse({
      budgetId: id(20),
      actorId: id(1),
      budgetVersion: server.budget.version,
      scopeRevision: server.revision,
      shareDetailsVisibleToAll: server.budget.shareDetailsVisibleToAll,
      permission: server.budget.permission,
      invitations: server.invitations,
    });
  }
  function commit(raw: BudgetSharingModeCommand) {
    const command = budgetSharingModeCommandSchema.parse(raw);
    if (server.budget.permission !== "owner") throw platformError("denied");
    const old = server.receipts.get(command.requestId);
    if (old) return structuredClone(old);
    if (
      command.expectedVersion !== server.budget.version ||
      command.expectedScopeRevision !== server.revision
    )
      throw platformError("version_conflict");
    const previousMode = server.budget.sharingMode;
    const removedMembers =
      command.mode === "personal"
        ? server.members.filter((row) => row.role !== "owner").length
        : 0;
    const cancelledInvitations =
      command.mode === "personal"
        ? server.invitations.filter((row) => row.role !== "owner").length
        : 0;
    if (command.mode === "personal") {
      server.members = server.members.filter((row) => row.role === "owner");
      server.invitations = server.invitations.filter(
        (row) => row.role === "owner",
      );
    }
    if (command.mode !== previousMode || removedMembers || cancelledInvitations)
      server.budget.version++;
    server.budget.sharingMode = command.mode;
    server.revision++;
    server.personalRevision++;
    const receipt = budgetSharingModeReceiptSchema.parse({
      command: command.command,
      requestId: command.requestId,
      budgetId: command.budgetId,
      actorId: id(1),
      previousMode,
      mode: command.mode,
      budgetVersion: server.budget.version,
      scopeRevision: server.revision,
      removedMembers,
      cancelledInvitations,
      committedAt: now,
    });
    server.receipts.set(command.requestId, receipt);
    return structuredClone(receipt);
  }
  const listBudgets = vi.fn(async () => ({
    scopeRevision: server.personalRevision,
    budgets: [structuredClone(server.budget)],
  }));
  const budgets = createBudgetCollection({
    context: modeContext,
    lifetime: lifetime.signal,
    scopeRevision: 100,
    initial: [
      {
        id: budget.id,
        name: budget.name,
        currency: budget.currency,
        version: budget.version,
        permission: budget.permission,
      },
    ],
    data: {
      listBudgets,
      mutateBudget: vi.fn(async () => {
        throw platformError("invalid_input");
      }),
    },
  });
  const persisted = createBrowserBudgetSharingModeJournal(
    storage,
    "a".repeat(20),
    modeContext,
    id(20),
  );
  const journal = {
    read: vi.fn(persisted.read.bind(persisted)),
    put: vi.fn(persisted.put.bind(persisted)),
    remove: vi.fn(persisted.remove.bind(persisted)),
  };
  const data = {
    readBudgetMembers: vi.fn<DataAdapter["readBudgetMembers"]>(async () =>
      roster(),
    ),
    readBudgetSharingInvitations: vi.fn<
      DataAdapter["readBudgetSharingInvitations"]
    >(async () => offers()),
    setBudgetSharingMode: vi.fn<DataAdapter["setBudgetSharingMode"]>(
      async (_context, command) => commit(command),
    ),
  };
  const sessions = new Set<ReturnType<typeof createBudgetSharingModeSession>>();
  function create(
    extra: { context?: SessionContext; lifetime?: AbortSignal } = {},
  ) {
    const owner = createBudgetSharingModeSession({
      context: extra.context ?? modeContext,
      lifetime: extra.lifetime ?? lifetime.signal,
      budgetId: id(20),
      data,
      budgets,
      journal,
      ...(options.readBatches ? { readBatches: options.readBatches } : {}),
    });
    sessions.add(owner);
    return owner;
  }
  const session = create();
  return {
    session,
    create,
    storage,
    lifetime,
    server,
    data,
    listBudgets,
    budgets,
    journal,
    persisted,
    roster,
    offers,
    commit,
    dispose() {
      for (const owner of sessions) owner.dispose();
      budgets.dispose();
      lifetime.abort();
    },
  };
}
