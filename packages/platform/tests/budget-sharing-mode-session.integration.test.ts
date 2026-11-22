import { afterEach, expect, it, vi } from "vitest";
import type {
  BudgetMembersResult,
  BudgetSharingInvitationsResult,
  BudgetSharingModeReceipt,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  id,
  modeCommand,
  modeContext,
  modeSessionFixture,
} from "./budget-sharing-mode-session-fixture.js";

const fixtures: ReturnType<typeof modeSessionFixture>[] = [];
function fixture(options: Parameters<typeof modeSessionFixture>[0] = {}) {
  const value = modeSessionFixture(options);
  fixtures.push(value);
  return value;
}
afterEach(() => {
  for (const value of fixtures.splice(0)) value.dispose();
  vi.useRealTimers();
});

it("starts all three reads concurrently and binds only coherent budget clocks", async () => {
  const f = fixture(),
    members = deferredAuth<BudgetMembersResult>(),
    offers = deferredAuth<BudgetSharingInvitationsResult>();
  const parent = deferredAuth<Awaited<ReturnType<typeof f.listBudgets>>>();
  f.listBudgets.mockReturnValueOnce(parent.promise);
  f.data.readBudgetMembers.mockReturnValueOnce(members.promise);
  f.data.readBudgetSharingInvitations.mockReturnValueOnce(offers.promise);
  const reading = f.session.refresh();
  await vi.waitFor(() =>
    expect(f.data.readBudgetSharingInvitations).toHaveBeenCalledTimes(1),
  );
  expect(f.listBudgets).toHaveBeenCalledTimes(1);
  expect(f.data.readBudgetMembers).toHaveBeenCalledTimes(1);
  expect(f.session.getSnapshot()).toMatchObject({
    status: "loading",
    review: null,
    mode: null,
  });
  members.resolve(f.roster());
  offers.resolve(f.offers());
  parent.resolve({
    scopeRevision: 100,
    budgets: [structuredClone(f.server.budget)],
  });
  await reading;
  expect(f.session.getSnapshot()).toMatchObject({
    status: "ready",
    mode: "shared",
    refreshing: false,
    review: {
      expectedVersion: 1,
      expectedScopeRevision: 0,
      removedMembers: 2,
      cancelledInvitations: 2,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  expect(f.data.readBudgetMembers.mock.calls[0]?.[0]).toEqual(modeContext);
});

it("reconciles changed replies once and never loops indefinitely", async () => {
  const f = fixture();
  f.data.readBudgetMembers.mockImplementationOnce(async () => {
    const old = f.roster();
    f.server.revision++;
    return old;
  });
  await f.session.refresh();
  expect(f.data.readBudgetMembers).toHaveBeenCalledTimes(2);
  expect(f.session.getSnapshot().review?.expectedScopeRevision).toBe(1);
  f.data.readBudgetMembers.mockImplementation(async () => ({
    ...f.roster(),
    scopeRevision: f.server.revision + 1,
  }));
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.readBudgetMembers).toHaveBeenCalledTimes(4);
  expect(f.session.getSnapshot()).toMatchObject({
    status: "error",
    review: null,
    refreshRequired: true,
  });
});

it("shares a read while raising its floor without borrowing the personal revision", async () => {
  const f = fixture(),
    held = deferredAuth<BudgetMembersResult>();
  f.data.readBudgetMembers.mockReturnValueOnce(held.promise);
  const reading = f.session.refresh();
  await vi.waitFor(() =>
    expect(f.data.readBudgetMembers).toHaveBeenCalledOnce(),
  );
  const old = f.roster();
  f.server.revision = 2;
  expect(f.session.refresh(2)).toBe(reading);
  held.resolve(old);
  await reading;
  expect(f.session.getSnapshot().review?.expectedScopeRevision).toBe(2);
  await expect(f.session.refresh(-1)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(f.data.readBudgetMembers).toHaveBeenCalledTimes(2);
});

it("does not publish a review when a subscriber raises its floor at publication", async () => {
  const f = fixture();
  let raised = false;
  f.session.subscribe(() => {
    if (!raised && f.session.getSnapshot().review) {
      raised = true;
      void f.session.refresh(1).catch(() => {});
    }
  });
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    review: null,
    status: "error",
    refreshRequired: true,
  });
});

it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "distinguishes %s from read errors",
  async (code) => {
    const f = fixture();
    f.data.readBudgetMembers.mockRejectedValueOnce(platformError(code));
    await expect(f.session.refresh()).rejects.toMatchObject({ code });
    expect(f.session.getSnapshot()).toMatchObject({
      status: "denied",
      review: null,
    });
    await expect(f.session.set(modeCommand)).rejects.toMatchObject({
      code: "denied",
    });
    expect(f.journal.put).not.toHaveBeenCalled();
  },
);

it("rejects malformed replies, starts independent reads after synchronous failure, and recovers by refresh", async () => {
  const f = fixture();
  f.data.readBudgetMembers.mockImplementationOnce(() => {
    throw new Error("Synthetic transport failure");
  });
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.listBudgets).toHaveBeenCalledOnce();
  expect(f.data.readBudgetSharingInvitations).toHaveBeenCalledOnce();
  f.data.readBudgetMembers.mockResolvedValueOnce({
    ...f.roster(),
    scopeRevision: -1,
  });
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.session.getSnapshot().status).toBe("error");
  await f.session.refresh();
  expect(f.session.getSnapshot().status).toBe("ready");
});

it("refuses unreviewed, malformed, foreign and stale intent before persistence", async () => {
  const f = fixture();
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "retry_later",
  });
  await f.session.refresh();
  for (const command of [
    { ...modeCommand, extra: true },
    { ...modeCommand, budgetId: id(21) },
  ])
    await expect(f.session.set(command)).rejects.toMatchObject({
      code: "invalid_input",
    });
  for (const command of [
    { ...modeCommand, expectedVersion: 2 },
    { ...modeCommand, expectedScopeRevision: 1 },
  ])
    await expect(f.session.set(command)).rejects.toMatchObject({
      code: "version_conflict",
    });
  expect(f.journal.put).not.toHaveBeenCalled();
  expect(f.data.setBudgetSharingMode).not.toHaveBeenCalled();
});

it("persists before dispatch, deduplicates reentrant intent, and clears protected review only after confirmation", async () => {
  const f = fixture(),
    held = deferredAuth<BudgetSharingModeReceipt>();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockImplementationOnce(
    async (_context, command) => {
      expect(f.persisted.read()).toEqual([command]);
      return held.promise;
    },
  );
  let same: Promise<BudgetSharingModeReceipt> | undefined;
  f.session.subscribe(() => {
    if (!same && f.session.getSnapshot().pending[0]?.status === "saving")
      same = f.session.set(modeCommand);
  });
  const writing = f.session.set(modeCommand);
  expect(same).toBe(writing);
  expect(f.session.set(modeCommand)).toBe(writing);
  expect(f.session.retry(modeCommand.requestId)).toBe(writing);
  expect(f.session.getSnapshot()).toMatchObject({
    mode: "personal",
    pending: [{ status: "saving" }],
  });
  await expect(
    f.session.set({ ...modeCommand, mode: "shared" }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.session.set({ ...modeCommand, requestId: id(4701) }),
  ).rejects.toMatchObject({ code: "retry_later" });
  await expect(f.session.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  await vi.waitFor(() =>
    expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce(),
  );
  const receipt = f.commit(modeCommand);
  held.resolve(receipt);
  await expect(writing).resolves.toEqual(receipt);
  expect(f.persisted.read()).toEqual([]);
  expect(f.session.getSnapshot()).toMatchObject({
    status: "ready",
    mode: "personal",
    pending: [],
    review: {
      expectedVersion: 2,
      expectedScopeRevision: 1,
      removedMembers: 0,
      cancelledInvitations: 0,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
});

it("allows a reviewed no-op without manufacturing a budget version change", async () => {
  const f = fixture();
  await f.session.refresh();
  await f.session.set(modeCommand);
  const receipt = await f.session.set({
    ...modeCommand,
    requestId: id(4701),
    expectedVersion: 2,
    expectedScopeRevision: 1,
  });
  expect(receipt).toMatchObject({
    budgetVersion: 2,
    scopeRevision: 2,
    removedMembers: 0,
    cancelledInvitations: 0,
  });
  expect(f.session.getSnapshot().review?.expectedScopeRevision).toBe(2);
});

it("recovers a lost committed reply across reload and retries only explicit exact intent", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockImplementationOnce(
    async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    },
  );
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    mode: "personal",
    pending: [{ status: "uncertain" }],
  });
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await expect(
    f.session.set({ ...modeCommand, requestId: id(4701) }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.session.dispose();
  const replacement = f.create();
  await replacement.refresh();
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
  expect(replacement.getSnapshot().pending).toMatchObject([
    { command: modeCommand, status: "uncertain" },
  ]);
  const receipt = await replacement.retry(modeCommand.requestId);
  expect(receipt).toEqual(f.server.receipts.get(modeCommand.requestId));
  expect(f.server.revision).toBe(1);
  expect(f.data.setBudgetSharingMode.mock.calls[1]?.[1]).toEqual(modeCommand);
  expect(replacement.getSnapshot().pending).toEqual([]);
  expect(f.persisted.read()).toEqual([]);
});

it("keeps current Shared grouping and new access after replaying an old Personal receipt", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockImplementationOnce(
    async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    },
  );
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.commit({
    ...modeCommand,
    requestId: id(4701),
    mode: "shared",
    expectedVersion: 2,
    expectedScopeRevision: 1,
  });
  f.server.members.push({
    ...f.server.members[0]!,
    userId: id(7),
    role: "edit",
  });
  f.server.revision++;
  const receipt = await f.session.retry(modeCommand.requestId);
  expect(receipt.mode).toBe("personal");
  expect(f.session.getSnapshot()).toMatchObject({
    mode: "shared",
    review: {
      expectedVersion: 3,
      expectedScopeRevision: 3,
      removedMembers: 1,
    },
  });
  expect(f.server.members.some((member) => member.userId === id(7))).toBe(true);
});

it("retains uncertain original outcome when a later retry is denied", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.server.budget.permission = "view";
  await expect(f.session.retry(modeCommand.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    status: "denied",
    review: null,
    pending: [{ status: "uncertain", retryError: { code: "denied" } }],
    error: { code: "transport_outcome_unknown" },
  });
  expect(f.persisted.read()).toEqual([modeCommand]);
});

it.each(["denied", "version_conflict", "invalid_input"] as const)(
  "retires a certain original %s refusal",
  async (code) => {
    const f = fixture();
    await f.session.refresh();
    f.data.setBudgetSharingMode.mockRejectedValueOnce(platformError(code));
    await expect(f.session.set(modeCommand)).rejects.toMatchObject({ code });
    expect(f.persisted.read()).toEqual([]);
    expect(f.session.getSnapshot().pending).toEqual([]);
    expect(f.session.getSnapshot().conflicts).toHaveLength(
      code === "version_conflict" ? 1 : 0,
    );
    if (code === "version_conflict") {
      f.session.dismissConflict(modeCommand.requestId);
      expect(f.session.getSnapshot().conflicts).toEqual([]);
    }
  },
);

it("treats a foreign receipt as uncertain and never confirms its counts", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockImplementationOnce(
    async (_context, command) => ({ ...f.commit(command), actorId: id(2) }),
  );
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.persisted.read()).toEqual([modeCommand]);
  expect(f.session.getSnapshot().pending[0]?.status).toBe("uncertain");
});

it("refuses storage failure before dispatch and permits local recovery", async () => {
  const f = fixture();
  await f.session.refresh();
  f.journal.put.mockImplementationOnce(() => {
    throw new Error("Synthetic storage failure");
  });
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.setBudgetSharingMode).not.toHaveBeenCalled();
  expect(f.session.getSnapshot().recoveryError).toBe(true);
  f.session.recover();
  expect(f.session.getSnapshot().recoveryError).toBe(false);
  await f.session.set(modeCommand);
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
});

it("repairs missing uncertain storage without replay and refuses a retry if repair fails", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.setBudgetSharingMode.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.persisted.remove(modeCommand.requestId);
  f.session.recover();
  expect(f.persisted.read()).toEqual([modeCommand]);
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
  f.persisted.remove(modeCommand.requestId);
  f.journal.put.mockImplementationOnce(() => {
    throw new Error("Synthetic storage failure");
  });
  await expect(f.session.retry(modeCommand.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.session.getSnapshot().pending[0]?.status).toBe("uncertain");
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
  f.session.recover();
  await f.session.retry(modeCommand.requestId);
  expect(f.server.revision).toBe(1);
});

it("repairs failed receipt cleanup locally without resurrecting confirmed intent", async () => {
  const f = fixture();
  await f.session.refresh();
  f.journal.remove.mockImplementationOnce(() => {
    throw new Error("Synthetic storage failure");
  });
  await f.session.set(modeCommand);
  expect(f.session.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
  });
  expect(f.persisted.read()).toEqual([modeCommand]);
  f.session.recover();
  expect(f.session.getSnapshot()).toMatchObject({
    recoveryError: false,
    pending: [],
  });
  expect(f.persisted.read()).toEqual([]);
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
});

it("preserves corrupted durable intent and refuses conflicting retained command data", async () => {
  const f = fixture();
  await f.session.refresh();
  f.persisted.put(modeCommand);
  const key = f.storage.key(0)!;
  f.storage.setItem(key, "{");
  f.session.recover();
  expect(f.session.getSnapshot().recoveryError).toBe(true);
  await expect(f.session.set(modeCommand)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.storage.getItem(key)).toBe("{");
  f.storage.setItem(key, JSON.stringify(modeCommand));
  f.session.recover();
  f.storage.setItem(key, JSON.stringify({ ...modeCommand, mode: "shared" }));
  f.session.recover();
  expect(f.session.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [{ command: modeCommand }],
  });
  expect(f.data.setBudgetSharingMode).not.toHaveBeenCalled();
});

it.each(["permission", "version", "mode", "error", "absence"])(
  "invalidates a held review after parent %s changes",
  async (kind) => {
    const f = fixture();
    await f.session.refresh();
    if (kind === "permission") f.server.budget.permission = "view";
    if (kind === "version") f.server.budget.version++;
    if (kind === "mode") f.server.budget.sharingMode = "personal";
    if (kind === "error")
      f.listBudgets.mockRejectedValueOnce(platformError("retry_later"));
    if (kind === "absence")
      f.listBudgets.mockResolvedValueOnce({ scopeRevision: 101, budgets: [] });
    await f.budgets.refresh().catch(() => {});
    expect(f.session.getSnapshot()).toMatchObject({
      review: null,
      mode: null,
      refreshRequired: true,
    });
    await expect(f.session.set(modeCommand)).rejects.toMatchObject({
      code:
        kind === "permission" || kind === "absence" ? "denied" : "retry_later",
    });
    expect(f.data.setBudgetSharingMode).not.toHaveBeenCalled();
  },
);

it("prevents an invalidated late private read from publishing into its replacement", async () => {
  const f = fixture(),
    held = deferredAuth<BudgetMembersResult>();
  f.data.readBudgetMembers.mockReturnValueOnce(held.promise);
  const old = f.session.refresh(),
    rejected = expect(old).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() =>
    expect(f.data.readBudgetMembers).toHaveBeenCalledOnce(),
  );
  const stale = f.roster();
  f.session.invalidate(platformError("denied"));
  f.server.revision = 2;
  const replacement = f.session.refresh(2);
  await rejected;
  await replacement;
  held.resolve(stale);
  await Promise.resolve();
  expect(f.session.getSnapshot()).toMatchObject({
    status: "ready",
    review: { expectedScopeRevision: 2 },
  });
});

it("returns a confirmed receipt even if the following read fails and retries only that read", async () => {
  const f = fixture();
  await f.session.refresh();
  f.data.readBudgetMembers.mockRejectedValueOnce(platformError("retry_later"));
  await expect(f.session.set(modeCommand)).resolves.toMatchObject({
    mode: "personal",
    scopeRevision: 1,
  });
  expect(f.session.getSnapshot()).toMatchObject({
    status: "error",
    pending: [],
    review: null,
    refreshError: { code: "retry_later" },
  });
  expect(f.persisted.read()).toEqual([]);
  await f.session.refresh();
  expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce();
  expect(f.session.getSnapshot().mode).toBe("personal");
});

it.each(["dispose", "parent"])(
  "fences late write completion after %s retirement while retaining durable intent",
  async (kind) => {
    const f = fixture(),
      held = deferredAuth<BudgetSharingModeReceipt>();
    await f.session.refresh();
    f.data.setBudgetSharingMode.mockReturnValueOnce(held.promise);
    const writing = f.session.set(modeCommand),
      rejected = expect(writing).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() =>
      expect(f.data.setBudgetSharingMode).toHaveBeenCalledOnce(),
    );
    const signal = f.data.setBudgetSharingMode.mock.calls[0]?.[2]?.signal;
    if (kind === "dispose") f.session.dispose();
    else f.lifetime.abort();
    expect(signal?.aborted).toBe(true);
    const state = f.session.getSnapshot();
    held.resolve(f.commit(modeCommand));
    await rejected;
    expect(f.session.getSnapshot()).toBe(state);
    expect(state).toMatchObject({
      status: "closed",
      pending: [],
      review: null,
    });
    expect(f.persisted.read()).toEqual([modeCommand]);
    const listener = vi.fn();
    f.session.subscribe(listener)();
    f.session.invalidate(platformError("denied"));
    expect(listener).not.toHaveBeenCalled();
  },
);

it("skips recovery for an already-aborted lifetime and rejects closed operations", async () => {
  const f = fixture(),
    aborted = new AbortController();
  aborted.abort();
  f.journal.read.mockClear();
  const closed = f.create({ lifetime: aborted.signal });
  expect(f.journal.read).not.toHaveBeenCalled();
  expect(closed.getSnapshot().status).toBe("closed");
  await expect(closed.refresh()).rejects.toMatchObject({ code: "cancelled" });
  await expect(closed.set(modeCommand)).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect(closed.retry(modeCommand.requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(() => closed.recover()).toThrow();
  expect(() => closed.dismissConflict(modeCommand.requestId)).toThrow();
  expect(() =>
    f.create({ context: { ...modeContext, mode: "local" } }),
  ).toThrow();
});

it("coordinates a whole review as one queued batch and cancels without starting queued reads", async () => {
  const batches = createReadBatches(),
    f = fixture({ readBatches: batches }),
    held = deferredAuth<void>(),
    blocker = new AbortController();
  const blocking = batches.run(() => held.promise, blocker.signal);
  const reading = f.session.refresh(),
    rejected = expect(reading).rejects.toMatchObject({ code: "cancelled" });
  await Promise.resolve();
  await Promise.resolve();
  expect(f.listBudgets).not.toHaveBeenCalled();
  f.session.dispose();
  await rejected;
  held.resolve();
  await blocking;
  expect(f.data.readBudgetMembers).not.toHaveBeenCalled();
  const replacement = f.create();
  await replacement.refresh();
  expect(replacement.getSnapshot().status).toBe("ready");
});
