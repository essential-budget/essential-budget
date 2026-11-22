import { afterEach, expect, it, vi } from "vitest";
import type {
  BudgetMemberReceipt,
  BudgetListResult,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { deferredAuth } from "./browser-auth-fixture.js";
import { createBudgetMemberMutationSession } from "../src/budget-member-mutation-session.js";
import {
  id,
  memberMutationFixture,
  memberRole,
  memberLeave,
  memberRoleReceipt,
  memberContext,
} from "./budget-member-mutation-fixture.js";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));
function setup(permission: "owner" | "view" = "owner") {
  const f = memberMutationFixture(permission);
  cleanups.push(f.dispose);
  return f;
}
it("persists before dispatch, deduplicates reentrant saves and projects only pending presentation", async () => {
  const f = setup(),
    held = deferredAuth<BudgetMemberReceipt>();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockReturnValue(held.promise);
  let reentered: Promise<BudgetMemberReceipt> | undefined;
  f.owner.subscribe(() => {
    if (!reentered && f.owner.getSnapshot().pending[0]?.status === "saving")
      reentered = f.owner.mutate(memberRole);
  });
  const writing = f.owner.mutate(memberRole);
  expect(reentered).toBe(writing);
  expect(f.owner.retry(memberRole.requestId)).toBe(writing);
  expect(f.journal.read()).toEqual([memberRole]);
  expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
  expect(
    f.owner.getSnapshot().rows.find((member) => member.userId === id(2))?.role,
  ).toBe("edit");
  expect(
    f.owner
      .getSnapshot()
      .roster?.members.find((member) => member.userId === id(2))?.role,
  ).toBe("view");
  const current = f.server();
  current.scopeRevision = 2;
  current.members[1] = { ...current.members[1]!, role: "edit", version: 2 };
  f.setServer(current);
  held.resolve(memberRoleReceipt);
  await expect(writing).resolves.toEqual(memberRoleReceipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    permission: "owner",
    pending: [],
    refreshRequired: false,
  });
  expect(f.owner.getSnapshot().roster?.scopeRevision).toBe(2);
  expect(f.journal.read()).toEqual([]);
});
it("keeps the original outcome uncertain when later authority denies an explicit replay", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  const current = f.server();
  current.members[0] = { ...current.members[0]!, role: "view", version: 2 };
  current.scopeRevision = 3;
  f.setServer(current);
  await f.budgets.refresh();
  f.data.mutateBudgetMember.mockRejectedValue(platformError("denied"));
  await expect(f.owner.retry(memberRole.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.getSnapshot().pending).toEqual([
    {
      command: memberRole,
      status: "uncertain",
      retryError: expect.objectContaining({ code: "denied" }),
    },
  ]);
  expect(f.journal.read()).toEqual([memberRole]);
});
it("retains the highest observed revision when confirming an older receipt after rejoining", async () => {
  const f = setup();
  const newest = f.server();
  newest.scopeRevision = 10;
  f.setServer(newest);
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockImplementation(async () => {
    const stale = f.server();
    stale.scopeRevision = 7;
    stale.members[1] = { ...stale.members[1]!, role: "edit", version: 2 };
    f.setServer(stale);
    return { ...memberRoleReceipt, scopeRevision: 5 };
  });
  await expect(f.owner.mutate(memberRole)).resolves.toMatchObject({
    scopeRevision: 5,
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    roster: null,
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  f.setServer(newest);
  await f.owner.refresh();
  expect(f.owner.getSnapshot().roster?.scopeRevision).toBe(10);
  expect(
    f.owner.getSnapshot().rows.find((member) => member.userId === id(2)),
  ).toMatchObject({ role: "view", version: 1 });
});
it("crosses an older pending read before refreshing current permission after leave commits", async () => {
  const f = setup("view");
  await f.owner.refresh();
  const old = f.list(),
    heldRead = deferredAuth<BudgetListResult>(),
    heldWrite = deferredAuth<BudgetMemberReceipt>();
  f.data.listBudgets.mockReturnValueOnce(heldRead.promise);
  const oldReading = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.data.listBudgets).toHaveBeenCalledTimes(2));
  f.data.mutateBudgetMember.mockReturnValueOnce(heldWrite.promise);
  const writing = f.owner.mutate(memberLeave);
  const current = f.server();
  current.members = current.members.filter((member) => member.userId !== id(1));
  current.scopeRevision = 2;
  f.setServer(current);
  heldWrite.resolve({
    command: "budget-member.leave",
    requestId: memberLeave.requestId,
    budgetId: id(20),
    actorId: id(1),
    userId: id(1),
    previousRole: "view",
    role: null,
    memberVersion: 2,
    scopeRevision: 2,
  });
  await vi.waitFor(() => expect(f.journal.read()).toEqual([]));
  heldRead.resolve(old);
  await oldReading;
  await writing;
  expect(f.owner.getSnapshot()).toMatchObject({
    permission: null,
    status: "denied",
    roster: null,
    pending: [],
    refreshRequired: false,
  });
  expect(f.data.listBudgets).toHaveBeenCalledTimes(3);
});
it("publishes newly discovered journal intent before refusing to invent a replacement save", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.put(memberRole);
  await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.getSnapshot().pending).toEqual([
    { command: memberRole, status: "uncertain" },
  ]);
  expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
});
it("allows hidden-list leave while an unrelated member command remains uncertain", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  const current = f.server();
  current.members[0] = { ...current.members[0]!, role: "view", version: 2 };
  current.scopeRevision = 3;
  f.setServer(current);
  await f.owner.refresh();
  expect(f.owner.getSnapshot()).toMatchObject({
    permission: "view",
    status: "denied",
    roster: null,
  });
  f.data.mutateBudgetMember.mockImplementationOnce(async () => {
    const left = f.server();
    left.members = left.members.filter((member) => member.userId !== id(1));
    left.scopeRevision = 4;
    f.setServer(left);
    return {
      command: "budget-member.leave",
      requestId: memberLeave.requestId,
      budgetId: id(20),
      actorId: id(1),
      userId: id(1),
      previousRole: "view",
      role: null,
      memberVersion: 3,
      scopeRevision: 4,
    };
  });
  await expect(f.owner.mutate(memberLeave)).resolves.toMatchObject({
    scopeRevision: 4,
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    permission: null,
    status: "denied",
    roster: null,
    pending: [{ command: memberRole, status: "uncertain" }],
  });
  expect(f.journal.read()).toEqual([memberRole]);
});
it("keeps conflict drafts and original versions after a known rejection", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockImplementationOnce(async () => {
    const current = f.server();
    current.members[1] = { ...current.members[1]!, role: "owner", version: 2 };
    current.scopeRevision = 2;
    f.setServer(current);
    throw platformError("version_conflict");
  });
  await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
    code: "version_conflict",
  });
  expect(f.owner.getSnapshot().conflicts).toEqual([
    {
      command: memberRole,
      error: expect.objectContaining({ code: "version_conflict" }),
    },
  ]);
  expect(Object.isFrozen(f.owner.getSnapshot().conflicts[0]?.command)).toBe(
    true,
  );
  expect(
    f.owner.getSnapshot().rows.find((member) => member.userId === id(2)),
  ).toMatchObject({ role: "owner", version: 2 });
  expect(f.journal.read()).toEqual([]);
  expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1);
  f.owner.dismissConflict(memberRole.requestId);
  expect(f.owner.getSnapshot().conflicts).toEqual([]);
});
it("rejects malformed, foreign-budget, changed intent and competing same-member saves before dispatch", async () => {
  const f = setup(),
    held = deferredAuth<BudgetMemberReceipt>();
  await f.owner.refresh();
  for (const raw of [
    null,
    {},
    { ...memberRole, budgetId: id(21) },
    { ...memberRole, actorId: id(2) },
  ])
    await expect(f.owner.mutate(raw)).rejects.toMatchObject({
      code: "invalid_input",
    });
  f.data.mutateBudgetMember.mockReturnValue(held.promise);
  const writing = f.owner.mutate(memberRole);
  await expect(
    f.owner.mutate({ ...memberRole, role: "owner" }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.owner.mutate({ ...memberRole, requestId: id(1002) }),
  ).rejects.toMatchObject({ code: "retry_later" });
  expect(f.journal.read()).toEqual([memberRole]);
  const failure = expect(writing).rejects.toMatchObject({ code: "denied" });
  held.reject(platformError("denied"));
  await failure;
  expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1);
});
it("dispatches independent member resources and reconciles only after both settle", async () => {
  const f = setup(),
    first = deferredAuth<BudgetMemberReceipt>(),
    second = deferredAuth<BudgetMemberReceipt>();
  const initial = f.server();
  initial.members.push({ ...initial.members[1]!, userId: id(4) });
  f.setServer(initial);
  await f.owner.refresh();
  const removal = {
    command: "budget-member.remove",
    requestId: id(1002),
    budgetId: id(20),
    userId: id(4),
    expectedVersion: 1,
  } as const;
  f.data.mutateBudgetMember.mockImplementation((_context, command) =>
    command.requestId === memberRole.requestId ? first.promise : second.promise,
  );
  const a = f.owner.mutate(memberRole),
    b = f.owner.mutate(removal);
  await vi.waitFor(() =>
    expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(2),
  );
  expect(
    f.owner.getSnapshot().rows.find((member) => member.userId === id(4)),
  ).toBeUndefined();
  first.resolve(memberRoleReceipt);
  await a;
  expect(f.owner.getSnapshot().refreshRequired).toBe(true);
  const current = f.server();
  current.scopeRevision = 3;
  current.members = current.members.filter((member) => member.userId !== id(4));
  current.members[1] = { ...current.members[1]!, role: "edit", version: 2 };
  f.setServer(current);
  second.resolve({
    command: "budget-member.remove",
    requestId: removal.requestId,
    budgetId: id(20),
    actorId: id(1),
    userId: id(4),
    previousRole: "view",
    role: null,
    memberVersion: 2,
    scopeRevision: 3,
  });
  await b;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    pending: [],
    refreshRequired: false,
    roster: { scopeRevision: 3 },
  });
  expect(f.journal.read()).toEqual([]);
});
it.each(["read", "put"] as const)(
  "surfaces journal %s failures and preserves intent without transport",
  async (method) => {
    const f = setup();
    await f.owner.refresh();
    const spy = vi.spyOn(f.journal, method).mockImplementation(() => {
      throw new Error("Synthetic private storage diagnostic");
    });
    await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot().recoveryError).toBe(true);
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
      "private storage diagnostic",
    );
    expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
    spy.mockRestore();
    f.owner.recover();
    expect(f.owner.getSnapshot().recoveryError).toBe(false);
  },
);
it("keeps a confirmed receipt confirmed when journal cleanup fails and retries only cleanup", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockImplementationOnce(async () => {
    const current = f.server();
    current.scopeRevision = 2;
    current.members[1] = { ...current.members[1]!, role: "edit", version: 2 };
    f.setServer(current);
    return memberRoleReceipt;
  });
  const remove = vi.spyOn(f.journal, "remove").mockImplementation(() => {
    throw new Error("Synthetic storage failure");
  });
  await expect(f.owner.mutate(memberRole)).resolves.toEqual(memberRoleReceipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
    status: "ready",
  });
  expect(f.journal.read()).toEqual([memberRole]);
  await expect(f.owner.retry(memberRole.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  remove.mockRestore();
  f.owner.recover();
  expect(f.journal.read()).toEqual([]);
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
  expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1);
});
it("preserves malformed and foreign recovered commands without dispatch", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.put(memberRole);
  const key = f.storage.key(0)!;
  for (const raw of [
    "{",
    JSON.stringify({ ...memberRole, budgetId: id(21) }),
    JSON.stringify({ ...memberRole, actorId: id(2) }),
  ]) {
    f.storage.setItem(key, raw);
    f.owner.recover();
    expect(f.owner.getSnapshot().recoveryError).toBe(true);
    await expect(f.owner.retry(memberRole.requestId)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.storage.getItem(key)).toBe(raw);
  }
  expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
});
it("recovers a lost reply in a replacement owner and retries the exact command explicitly", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.mutate(memberRole)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.owner.dispose();
  const replacement = createBudgetMemberMutationSession({
    context: memberContext,
    lifetime: f.lifetime.signal,
    budgetId: id(20),
    data: f.data,
    budgets: f.budgets,
    journal: f.journal,
  });
  cleanups.push(replacement.dispose);
  expect(replacement.getSnapshot().pending).toEqual([
    { command: memberRole, status: "uncertain" },
  ]);
  expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1);
  f.data.mutateBudgetMember.mockImplementationOnce(async () => {
    const current = f.server();
    current.scopeRevision = 2;
    current.members[1] = { ...current.members[1]!, role: "edit", version: 2 };
    f.setServer(current);
    return memberRoleReceipt;
  });
  await expect(replacement.retry(memberRole.requestId)).resolves.toEqual(
    memberRoleReceipt,
  );
  expect(f.data.mutateBudgetMember.mock.calls[1]?.[1]).toEqual(memberRole);
  expect(f.journal.read()).toEqual([]);
});
it("clears private state on retirement and ignores a late committed reply while retaining recovery", async () => {
  const f = setup(),
    held = deferredAuth<BudgetMemberReceipt>();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockReturnValue(held.promise);
  const outcome = f.owner.mutate(memberRole).catch((error: unknown) => error);
  await vi.waitFor(() =>
    expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1),
  );
  f.lifetime.abort();
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    permission: null,
    roster: null,
    rows: [],
    pending: [],
    closed: true,
  });
  held.resolve(memberRoleReceipt);
  await Promise.resolve();
  expect(f.journal.read()).toEqual([memberRole]);
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  await expect(f.owner.retry(memberRole.requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
});
it("does not turn a committed command into failure when the current read fails", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.mutateBudgetMember.mockResolvedValue(memberRoleReceipt);
  f.data.readBudgetMembers.mockRejectedValue(
    new Error("Synthetic private read detail"),
  );
  await expect(f.owner.mutate(memberRole)).resolves.toEqual(memberRoleReceipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    roster: null,
    pending: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "private read detail",
  );
  expect(f.journal.read()).toEqual([]);
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.mutateBudgetMember).toHaveBeenCalledTimes(1);
});
it("clears a previously visible non-owner roster when refreshed parent details hide it", async () => {
  const f = setup("view"),
    current = f.server();
  current.shareDetailsVisibleToAll = true;
  f.setServer(current);
  await f.owner.refresh();
  expect(f.owner.getSnapshot().rows).toHaveLength(3);
  current.shareDetailsVisibleToAll = false;
  current.budgetVersion = 2;
  current.scopeRevision = 2;
  f.setServer(current);
  await f.budgets.refresh();
  expect(f.owner.getSnapshot()).toMatchObject({
    permission: "view",
    roster: null,
    rows: [],
    refreshRequired: true,
  });
  await f.owner.refresh();
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "denied",
    refreshRequired: false,
  });
});
it("never publishes an older visible roster against a hidden parent snapshot", async () => {
  const f = setup("view"),
    old = f.server();
  old.shareDetailsVisibleToAll = true;
  f.setServer(old);
  await f.owner.refresh();
  const hidden = { ...old, shareDetailsVisibleToAll: false };
  f.setServer(hidden);
  f.data.readBudgetMembers.mockResolvedValue(old);
  const before = f.data.readBudgetMembers.mock.calls.length;
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.readBudgetMembers.mock.calls.length - before).toBe(2);
  expect(f.owner.getSnapshot()).toMatchObject({
    roster: null,
    rows: [],
    refreshRequired: true,
  });
});
it("never grants local capability or starts work after an already retired lifetime", async () => {
  const f = setup();
  expect(() =>
    createBudgetMemberMutationSession({
      context: { ...memberContext, mode: "local" },
      lifetime: f.lifetime.signal,
      budgetId: id(20),
      data: f.data,
      budgets: f.budgets,
      journal: f.journal,
    }),
  ).toThrow();
  f.lifetime.abort();
  const retired = createBudgetMemberMutationSession({
    context: memberContext,
    lifetime: f.lifetime.signal,
    budgetId: id(20),
    data: f.data,
    budgets: f.budgets,
    journal: f.journal,
  });
  cleanups.push(retired.dispose);
  expect(retired.getSnapshot().closed).toBe(true);
  await expect(retired.mutate(memberLeave)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
});
it("uses stable validation errors for malformed recovery identifiers", async () => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.retry("invalid")).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(() => f.owner.dismissConflict("invalid")).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
  await expect(f.owner.retry(id(9999))).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(f.data.mutateBudgetMember).not.toHaveBeenCalled();
});
