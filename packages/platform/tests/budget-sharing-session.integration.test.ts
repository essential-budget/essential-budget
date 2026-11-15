import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetSharingSession } from "../src/budget-sharing-session.js";
import { createBrowserBudgetMemberJournal } from "../src/budget-member-journal.js";
import { createBrowserBudgetInvitationCancelJournal } from "../src/budget-invitation-cancel-journal.js";
import { budgetSharingSessionFixture } from "./budget-sharing-session-fixture.js";
import {
  memberContext,
  memberRole,
  memberRoleReceipt,
  memberLeave,
} from "./budget-member-mutation-fixture.js";
import {
  invitationRoleCommand,
  invitationRoleReceipt,
  invitationBindCommand,
  invitationBindReceipt,
  invitationIssueCommand,
  invitationIssueReceipt,
} from "./budget-invitation-writes-fixture.js";
import {
  invitationCancelCommand,
  invitationCancelReceipt,
} from "./budget-sharing-invitations-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const fixtures: ReturnType<typeof budgetSharingSessionFixture>[] = [];
function setup() {
  const f = budgetSharingSessionFixture();
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
});

it("constructs without reads, keeps stable budget owners and reads only requested details", async () => {
  const f = setup();
  expect(f.session.forBudget(id(20))).toBe(f.owner);
  await f.session.refreshObserved();
  expect(f.data.listBudgets).not.toHaveBeenCalled();
  expect(f.data.readBudgetMembers).not.toHaveBeenCalled();
  await f.owner.members.refresh();
  expect(f.data.readBudgetSharingInvitations).not.toHaveBeenCalled();
  expect(f.owner.members.getSnapshot().rows).toHaveLength(3);
  expect(f.owner.invitations.getSnapshot().status).toBe("idle");
});

it("starts roster, invitations and authority reads in one batch and drains all before releasing it", async () => {
  const f = setup(),
    held = deferredAuth<void>(),
    started: string[] = [];
  const parent = f.data.listBudgets.getMockImplementation()!,
    roster = f.data.readBudgetMembers.getMockImplementation()!,
    sharing = f.data.readBudgetSharingInvitations.getMockImplementation()!;
  f.data.listBudgets.mockImplementation(async (...args) => {
    started.push("parent");
    await held.promise;
    return parent(...args);
  });
  f.data.readBudgetMembers.mockImplementation(async (...args) => {
    started.push("members");
    await held.promise;
    return roster(...args);
  });
  f.data.readBudgetSharingInvitations.mockImplementation(async (...args) => {
    started.push("invitation");
    await held.promise;
    return sharing(...args);
  });
  const pending = f.owner.refresh();
  await vi.waitFor(() => expect(started).toHaveLength(4));
  const next = vi.fn(async () => {}),
    queued = f.scheduler.run(next, f.lifetime.signal);
  expect(next).not.toHaveBeenCalled();
  held.resolve();
  await pending;
  await queued;
  expect(f.owner.invitations.getSnapshot().status).toBe("ready");
  expect(f.owner.cancellations.getSnapshot().status).toBe("ready");
});

it("keeps a failed read from releasing the batch while another read is pending", async () => {
  const f = setup(),
    held = deferredAuth<void>();
  f.data.readBudgetMembers.mockRejectedValue(platformError("retry_later"));
  const read = f.data.readBudgetSharingInvitations.getMockImplementation()!;
  f.data.readBudgetSharingInvitations.mockImplementation(async (...args) => {
    await held.promise;
    return read(...args);
  });
  const pending = f.owner.refresh().catch((error) => error);
  await vi.waitFor(() =>
    expect(f.owner.members.getSnapshot().status).toBe("error"),
  );
  const next = vi.fn(async () => {}),
    queued = f.scheduler.run(next, f.lifetime.signal);
  expect(next).not.toHaveBeenCalled();
  held.resolve();
  expect(await pending).toMatchObject({ code: "retry_later" });
  await queued;
  expect(f.invalidated).not.toHaveBeenCalled();
});

it("refreshes both invitation views and the observed roster to the committed role revision", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.setBudgetInvitationRole.mockImplementation(async () => {
    f.revision(2);
    f.setSharing({
      ...f.sharing(),
      invitations: f
        .sharing()
        .invitations.map((row) => ({ ...row, role: "edit", version: 2 })),
    });
    return invitationRoleReceipt;
  });
  const a = f.owner.invitations.mutate(invitationRoleCommand),
    b = f.owner.invitations.mutate({ ...invitationRoleCommand });
  expect(a).toBe(b);
  await expect(a).resolves.toEqual(invitationRoleReceipt);
  expect(f.owner.cancellations.getSnapshot().rows[0]).toMatchObject({
    role: "edit",
    version: 2,
  });
  expect(f.owner.members.getSnapshot().roster?.scopeRevision).toBe(2);
  expect(f.storage.length).toBe(0);
});

it("does not replay a lost cancellation automatically or replace its exact journal", async () => {
  const f = setup();
  await f.owner.refresh();
  let lost = true;
  f.data.cancelBudgetInvitation.mockImplementation(async () => {
    f.revision(8);
    f.setSharing({ ...f.sharing(), invitations: [] });
    if (lost) {
      lost = false;
      throw platformError("transport_outcome_unknown");
    }
    return invitationCancelReceipt;
  });
  await expect(
    f.owner.cancellations.mutate(invitationCancelCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  await f.session.refreshObserved();
  expect(f.data.cancelBudgetInvitation).toHaveBeenCalledTimes(1);
  expect(f.owner.cancellations.getSnapshot().pending).toMatchObject([
    { command: invitationCancelCommand, status: "uncertain" },
  ]);
  await expect(
    f.owner.cancellations.retry(invitationCancelCommand.requestId),
  ).resolves.toEqual(invitationCancelReceipt);
  expect(f.storage.length).toBe(0);
});

it("retains confirmed member changes if related sharing refresh fails", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockImplementation(async () => {
    f.revision(2);
    f.setServer({
      ...f.server(),
      members: f
        .server()
        .members.map((row) =>
          row.userId === id(2) ? { ...row, role: "edit", version: 2 } : row,
        ),
    });
    f.data.readBudgetSharingInvitations.mockRejectedValue(
      platformError("retry_later"),
    );
    return memberRoleReceipt;
  });
  await expect(f.owner.members.mutate(memberRole)).resolves.toEqual(
    memberRoleReceipt,
  );
  expect(
    f.owner.members.getSnapshot().rows.find((row) => row.userId === id(2))
      ?.role,
  ).toBe("edit");
  expect(f.owner.invitations.getSnapshot().refreshError?.code).toBe(
    "retry_later",
  );
  expect(f.storage.length).toBe(0);
});

it("clears private invitation details immediately when parent permission changes", async () => {
  const f = setup();
  await f.owner.refresh();
  f.setServer({
    ...f.server(),
    members: f
      .server()
      .members.map((row) =>
        row.userId === memberContext.userId ? { ...row, role: "view" } : row,
      ),
  });
  await f.budgets.refresh();
  expect(f.owner.members.getSnapshot().rows).toEqual([]);
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  expect(f.owner.cancellations.getSnapshot().rows).toEqual([]);
  await f.owner.refresh();
  expect(f.owner.members.getSnapshot()).toMatchObject({
    permission: "view",
    status: "denied",
    closed: false,
  });
  await expect(f.owner.members.mutate(memberLeave)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.data.mutateBudgetMember).toHaveBeenCalled();
  expect(f.invalidated).not.toHaveBeenCalled();
});

it("hides invitations during an uncertain self change and keeps recovery after access removal", async () => {
  const f = setup();
  await f.owner.refresh();
  const command = {
    ...memberRole,
    userId: memberContext.userId,
    requestId: id(1100),
  };
  const held = deferredAuth<never>();
  f.data.mutateBudgetMember.mockImplementation(() => held.promise);
  const pending = f.owner.members.mutate(command).catch((error) => error);
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  held.reject(platformError("transport_outcome_unknown"));
  await pending;
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  f.setServer({
    ...f.server(),
    members: f
      .server()
      .members.filter((row) => row.userId !== memberContext.userId),
  });
  await f.budgets.refresh();
  const journal = createBrowserBudgetMemberJournal(
    f.storage,
    "a".repeat(20),
    memberContext,
    id(20),
  );
  expect(journal.read()).toEqual([command]);
  expect(f.owner.members.getSnapshot().pending).toMatchObject([
    { command, status: "uncertain" },
  ]);
  expect(f.invalidated).not.toHaveBeenCalled();
});

it("keeps uncertainty through owner replacement and never fabricates an invitation on historical retry", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(
    f.owner.cancellations.mutate(invitationCancelCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  f.session.dispose();
  const replacement = createBudgetSharingSession(f.options);
  try {
    const owner = replacement.forBudget(id(20));
    expect(owner.cancellations.getSnapshot().pending).toMatchObject([
      { command: invitationCancelCommand },
    ]);
    f.revision(9);
    f.setSharing({ ...f.sharing(), invitations: [] });
    f.data.cancelBudgetInvitation.mockResolvedValue(invitationCancelReceipt);
    await expect(
      owner.cancellations.retry(invitationCancelCommand.requestId),
    ).resolves.toEqual(invitationCancelReceipt);
    expect(owner.invitations.getSnapshot().rows).toEqual([]);
    expect(owner.cancellations.getSnapshot().rows).toEqual([]);
    expect(f.storage.length).toBe(0);
  } finally {
    replacement.dispose();
  }
});

it.each(["unauthenticated", "membership_required"] as const)(
  "retires all private owners on %s",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.data.readBudgetSharingInvitations.mockRejectedValue(platformError(code));
    await expect(f.owner.invitations.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(platformError(code));
    expect(f.owner.members.getSnapshot().closed).toBe(true);
    expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
    expect(() => f.session.forBudget(id(20))).toThrow();
  },
);

it("captures ports and context before callers replace their options", async () => {
  const f = setup();
  f.options.context.userId = id(888);
  f.options.data = {
    ...f.data,
    readBudgetMembers: vi.fn(async () => {
      throw new Error("Unexpected replacement port");
    }),
  };
  f.options.budgets = {
    ...f.budgets,
    refresh: vi.fn(async () => {
      throw new Error("Unexpected replacement parent");
    }),
  };
  f.options.invalidated = vi.fn();
  await f.owner.refresh();
  expect(f.owner.members.getSnapshot().roster?.actorId).toBe(
    memberContext.userId,
  );
  expect(f.options.data.readBudgetMembers).not.toHaveBeenCalled();
  expect(f.options.budgets.refresh).not.toHaveBeenCalled();
});

it("preserves durable cancellation intent when the authenticated lifetime closes", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(
    f.owner.cancellations.mutate(invitationCancelCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  f.lifetime.abort();
  expect(f.owner.cancellations.getSnapshot()).toMatchObject({
    status: "closed",
    rows: [],
    pending: [],
  });
  expect(
    createBrowserBudgetInvitationCancelJournal(
      f.storage,
      "a".repeat(20),
      memberContext,
      id(20),
    ).read(),
  ).toEqual([invitationCancelCommand]);
});

it.each([
  [invitationBindCommand, invitationBindReceipt, "bindBudgetInvitation"],
  [invitationIssueCommand, invitationIssueReceipt, "issueBudgetInvitation"],
] as const)(
  "reconciles the existing %s command through its original owner",
  async (command, receipt, method) => {
    const f = setup();
    await f.owner.refresh();
    if (method === "bindBudgetInvitation") {
      f.data.bindBudgetInvitation.mockImplementation(async () => {
        f.revision(invitationBindReceipt.scopeRevision);
        return invitationBindReceipt;
      });
    } else {
      f.data.issueBudgetInvitation.mockImplementation(async () => {
        f.revision(invitationIssueReceipt.scopeRevision);
        return invitationIssueReceipt;
      });
    }
    await expect(f.owner.invitations.mutate(command)).resolves.toEqual(receipt);
    expect(f.owner.cancellations.getSnapshot().sharing?.scopeRevision).toBe(
      receipt.scopeRevision,
    );
    expect(f.storage.length).toBe(0);
  },
);

it("rejects a stale roster below an explicit budget floor", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.members.refresh(2)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.members.getSnapshot()).toMatchObject({
    status: "error",
    rows: [],
    refreshRequired: true,
  });
  f.revision(2);
  await f.owner.members.refresh();
  expect(f.owner.members.getSnapshot().roster?.scopeRevision).toBe(2);
});

it("raises sibling reads to a newer revision learned in the same bounded batch", async () => {
  const f = setup();
  f.revision(2);
  const read = f.data.readBudgetSharingInvitations.getMockImplementation()!;
  f.data.readBudgetSharingInvitations.mockImplementationOnce(
    async (...args) => ({ ...(await read(...args)), scopeRevision: 1 }),
  );
  await f.owner.refresh();
  expect(f.data.readBudgetSharingInvitations).toHaveBeenCalledTimes(4);
  expect(f.owner.invitations.getSnapshot().sharing?.scopeRevision).toBe(2);
  expect(f.owner.cancellations.getSnapshot().sharing?.scopeRevision).toBe(2);
});

it("withholds invitation results until their current parent authority agrees", async () => {
  const f = setup(),
    held = deferredAuth<ReturnType<typeof f.list>>();
  f.data.listBudgets.mockImplementation(() => held.promise);
  const pending = f.owner.invitations.refresh().catch((error) => error);
  await vi.waitFor(() =>
    expect(f.data.readBudgetSharingInvitations).toHaveBeenCalledTimes(2),
  );
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  f.setServer({
    ...f.server(),
    members: f
      .server()
      .members.filter((row) => row.userId !== memberContext.userId),
  });
  held.resolve(f.list());
  await pending;
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  expect(f.owner.cancellations.getSnapshot().rows).toEqual([]);
  expect(f.invalidated).not.toHaveBeenCalled();
});
