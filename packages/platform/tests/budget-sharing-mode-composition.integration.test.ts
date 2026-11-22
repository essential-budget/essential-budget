import { afterEach, expect, it, vi } from "vitest";
import {
  budgetMemberReceiptSchema,
  subscriptionRequestSchema,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createBudgetSharingSession } from "../src/budget-sharing-session.js";
import { createReadBatches } from "../src/read-batches.js";
import {
  modeSessionFixture,
  modeContext,
  modeCommand,
  id,
} from "./budget-sharing-mode-session-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop();
});
function setup() {
  const f = modeSessionFixture();
  f.session.dispose();
  const data = {
    ...f.data,
    mutateBudgetMember: vi.fn<DataAdapter["mutateBudgetMember"]>(async () => {
      throw platformError("transport_outcome_unknown");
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
        scopeRevision: f.server.revision,
        minimumRetainedRevision: 0,
        changes: [],
      }),
    ),
  };
  const invalidated = vi.fn(),
    batches = createReadBatches();
  const options = {
    context: modeContext,
    lifetime: f.lifetime.signal,
    projectReference: "a".repeat(20),
    storage: f.storage,
    data,
    budgets: f.budgets,
    readBatches: batches,
    invalidated,
  };
  const sharing = createBudgetSharingSession(options),
    owner = sharing.forBudget(id(20));
  cleanup.push(() => {
    sharing.dispose();
    f.dispose();
  });
  return { ...f, data, invalidated, batches, options, sharing, owner };
}

it("keeps mode lazy, observes its own review and shares the authenticated owner identity", async () => {
  const f = setup();
  await f.sharing.refreshObserved();
  expect(f.data.readBudgetMembers).not.toHaveBeenCalled();
  expect(f.owner.mode.getSnapshot().status).toBe("idle");
  await f.owner.mode.refresh();
  expect(f.owner.mode.getSnapshot()).toMatchObject({
    status: "ready",
    mode: "shared",
    review: {
      expectedScopeRevision: 0,
      removedMembers: 2,
      cancelledInvitations: 2,
    },
  });
  expect(f.owner.members.getSnapshot().status).toBe("idle");
  expect(f.owner.invitations.getSnapshot().status).toBe("idle");
  expect(f.sharing.forBudget(id(20)).mode).toBe(f.owner.mode);
  expect(f.owner.revision()).toBe(0);
});

it("reconciles a committed mode and all observed sibling lists without nesting batches", async () => {
  const f = setup();
  await f.owner.refresh();
  const a = f.owner.mode.set(modeCommand),
    b = f.owner.mode.set({ ...modeCommand });
  expect(a).toBe(b);
  await expect(a).resolves.toMatchObject({
    removedMembers: 2,
    cancelledInvitations: 2,
    scopeRevision: 1,
  });
  expect(f.owner.mode.getSnapshot()).toMatchObject({
    mode: "personal",
    pending: [],
    review: {
      expectedVersion: 2,
      expectedScopeRevision: 1,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  expect(f.owner.members.getSnapshot().rows.map((row) => row.role)).toEqual([
    "owner",
    "owner",
  ]);
  for (const child of [f.owner.invitations, f.owner.cancellations]) {
    expect(child.getSnapshot().rows.map((row) => row.role)).toEqual(["owner"]);
    expect(child.getSnapshot().sharing?.scopeRevision).toBe(1);
  }
  expect(f.owner.revision()).toBe(1);
  expect(f.budgets.getSnapshot().scopeRevision).toBe(101);
  expect(f.storage.length).toBe(0);
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
});

it("refreshes an observed mode review after a member write and rejects its earlier confirmation", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockImplementationOnce(
    async (_context, command) => {
      f.server.members = f.server.members.map((row) =>
        row.userId === id(2) ? { ...row, role: "edit", version: 2 } : row,
      );
      f.server.revision++;
      return budgetMemberReceiptSchema.parse({
        command: command.command,
        requestId: command.requestId,
        budgetId: id(20),
        actorId: id(1),
        userId: id(2),
        previousRole: "view",
        role: "edit",
        memberVersion: 2,
        scopeRevision: 1,
      });
    },
  );
  await f.owner.members.mutate({
    command: "budget-member.role.set",
    requestId: id(4800),
    budgetId: id(20),
    userId: id(2),
    role: "edit",
    expectedVersion: 1,
  });
  expect(f.owner.mode.getSnapshot().review).toMatchObject({
    expectedVersion: 1,
    expectedScopeRevision: 1,
  });
  await expect(f.owner.mode.set(modeCommand)).rejects.toMatchObject({
    code: "version_conflict",
  });
  expect(f.data.setBudgetSharingMode).not.toHaveBeenCalled();
  expect(f.storage.length).toBe(0);
});

it("propagates budget floors across all observed children without using the personal clock", async () => {
  const f = setup();
  await f.owner.refresh();
  f.server.revision = 4;
  f.server.personalRevision = 200;
  await f.owner.refreshObserved(4);
  expect(f.owner.revision()).toBe(4);
  expect(f.owner.mode.getSnapshot().review?.expectedScopeRevision).toBe(4);
  expect(f.owner.members.getSnapshot().roster?.scopeRevision).toBe(4);
  expect(f.owner.invitations.getSnapshot().sharing?.scopeRevision).toBe(4);
  expect(f.budgets.getSnapshot().scopeRevision).toBe(200);
});

it("recovers mode intent after replacement and replays only the explicit original request", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.setBudgetSharingMode.mockImplementationOnce(
    async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    },
  );
  await expect(f.owner.mode.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.sharing.dispose();
  const replacement = createBudgetSharingSession(f.options);
  cleanup.push(replacement.dispose);
  const owner = replacement.forBudget(id(20));
  await owner.refresh();
  expect(owner.mode.getSnapshot().pending).toMatchObject([
    { command: modeCommand, status: "uncertain" },
  ]);
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
  await owner.mode.retry(modeCommand.requestId);
  expect(f.data.setBudgetSharingMode.mock.calls[1]?.[1]).toEqual(modeCommand);
  expect(owner.mode.getSnapshot().pending).toEqual([]);
  expect(f.server.revision).toBe(1);
});

it("retains mode recovery after current budget authority disappears", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.setBudgetSharingMode.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(f.owner.mode.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.server.budget.permission = "view";
  await f.budgets.refresh();
  expect(f.owner.mode.getSnapshot()).toMatchObject({
    status: "denied",
    review: null,
    pending: [{ command: modeCommand }],
  });
  await expect(f.owner.mode.retry(modeCommand.requestId)).rejects.toMatchObject(
    { code: "transport_outcome_unknown" },
  );
  expect(f.owner.mode.getSnapshot().pending[0]?.retryError?.code).toBe(
    "denied",
  );
  expect(f.persisted.read()).toEqual([modeCommand]);
  expect(f.invalidated).not.toHaveBeenCalled();
});

it.each(["unauthenticated", "membership_required"] as const)(
  "retires every sharing child when mode reads report %s",
  async (code) => {
    const f = setup();
    await f.owner.mode.refresh();
    f.data.readBudgetMembers.mockRejectedValueOnce(platformError(code));
    await expect(f.owner.mode.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(platformError(code));
    for (const child of [
      f.owner.mode,
      f.owner.members,
      f.owner.invitations,
      f.owner.cancellations,
    ])
      expect(child.getSnapshot().closed).toBe(true);
  },
);

it("hides the mode review throughout unresolved self-membership recovery", async () => {
  const f = setup();
  await f.owner.refresh();
  const held = deferredAuth<never>();
  f.data.mutateBudgetMember.mockReturnValueOnce(held.promise);
  const operation = f.owner.members.mutate({
    command: "budget-member.role.set",
    requestId: id(4801),
    budgetId: id(20),
    userId: id(1),
    role: "edit",
    expectedVersion: 1,
  });
  const rejected = expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.mode.getSnapshot().review).toBeNull();
  held.reject(platformError("transport_outcome_unknown"));
  await rejected;
  expect(f.owner.mode.getSnapshot().review).toBeNull();
  await expect(f.owner.mode.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.mode.getSnapshot().review).toBeNull();
});

it("invalidates mode with siblings and fences a late mode reply after sharing disposal", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(platformError("retry_later"));
  expect(f.owner.mode.getSnapshot()).toMatchObject({
    review: null,
    refreshRequired: true,
  });
  await f.owner.refresh();
  const held =
    deferredAuth<Awaited<ReturnType<typeof f.data.setBudgetSharingMode>>>();
  f.data.setBudgetSharingMode.mockReturnValueOnce(held.promise);
  const operation = f.owner.mode.set(modeCommand),
    rejected = expect(operation).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
  await vi.waitFor(() =>
    expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce(),
  );
  f.sharing.dispose();
  const state = f.owner.mode.getSnapshot();
  held.resolve(f.commit(modeCommand));
  await rejected;
  expect(f.owner.mode.getSnapshot()).toBe(state);
  expect(state.closed).toBe(true);
  expect(f.persisted.read()).toEqual([modeCommand]);
});
