import { afterEach, expect, it, vi } from "vitest";
import type { BudgetInvitationCancelCommand } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetInvitationCancelSession } from "../src/budget-invitation-cancel-session.js";
import type { BudgetInvitationCancelJournal } from "../src/budget-invitation-cancel-journal.js";
import { createBrowserBudgetInvitationCancelJournal } from "../src/budget-invitation-cancel-journal.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memberAdapter, memberId as id } from "./budget-members-fixture.js";
import {
  sharingInvitationsFixture,
  invitationCancelCommand as command,
  invitationCancelReceipt as receipt,
} from "./budget-sharing-invitations-fixture.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(recovered: BudgetInvitationCancelCommand[] = []) {
  const records = new Map(recovered.map((entry) => [entry.requestId, entry]));
  const journal = {
    read: vi.fn(() => [...records.values()]),
    put: vi.fn((entry: BudgetInvitationCancelCommand) => {
      records.set(entry.requestId, entry);
    }),
    remove: vi.fn((requestId: string) => {
      records.delete(requestId);
    }),
  };
  let current = sharingInvitationsFixture();
  const f = memberAdapter(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate") {
      current = { ...current, scopeRevision: 8, invitations: [] };
      return receipt;
    }
    return current;
  });
  const lifetime = new AbortController();
  const owner = createBudgetInvitationCancelSession({
    context: f.context,
    lifetime: lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journal,
  });
  cleanups.push(() => {
    owner.dispose();
    f.scope.clear();
  });
  return {
    ...f,
    lifetime,
    owner,
    journal,
    records,
    setCurrent(value: typeof current) {
      current = value;
    },
  };
}
it("persists exact intent before dispatch, hides only its pending row and confirms with a fresh read", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate") {
      expect(f.records.get(command.requestId)).toEqual(command);
      return held.promise;
    }
    return {
      ...sharingInvitationsFixture(),
      scopeRevision: 8,
      invitations: [],
    };
  });
  const pending = f.owner.cancel(command);
  expect(f.owner.cancel({ ...command })).toBe(pending);
  expect(f.owner.getSnapshot()).toMatchObject({
    rows: [],
    sharing: { invitations: [{ id: id(30) }] },
    pending: [{ command, status: "saving" }],
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(2));
  held.resolve(receipt);
  await expect(pending).resolves.toEqual(receipt);
  expect(f.records.size).toBe(0);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [],
    pending: [],
    refreshRequired: false,
  });
  expect(
    f.transport.execute.mock.calls.map(([call]) => call.operation),
  ).toEqual([
    "budget-sharing-invitations.read",
    "budget-invitation-cancel.mutate",
    "budget-sharing-invitations.read",
  ]);
});
it("recovers reload intent without automatic writes or optimistic suppression", async () => {
  const f = setup([command]);
  expect(f.owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  expect(f.transport.execute).not.toHaveBeenCalled();
  await f.owner.refresh();
  expect(f.owner.getSnapshot().rows).toHaveLength(1);
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot().pending).toEqual([]);
});
it("retains the same uncertain command after a denied retry and separately refreshes current authority", async () => {
  const f = setup([command]);
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate")
      throw platformError("denied");
    return {
      ...sharingInvitationsFixture(),
      permission: "edit",
      shareDetailsVisibleToAll: true,
    };
  });
  await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
    requestId: command.requestId,
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    sharing: { permission: "edit" },
    pending: [{ command, status: "uncertain", retryError: { code: "denied" } }],
  });
  expect(f.records.get(command.requestId)).toEqual(command);
  await expect(
    f.owner.cancel({ ...command, requestId: id(1001) }),
  ).rejects.toMatchObject({ code: "denied" });
});
it("does not replace a newer list or permission with an older historical receipt", async () => {
  const f = setup([command]);
  f.setCurrent({ ...sharingInvitationsFixture(), scopeRevision: 40 });
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "budget-invitation-cancel.mutate"
      ? receipt
      : {
          ...sharingInvitationsFixture(),
          permission: "view",
          shareDetailsVisibleToAll: true,
          scopeRevision: 39,
        },
  );
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
    pending: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  f.transport.execute.mockResolvedValue({
    ...sharingInvitationsFixture(),
    permission: "view",
    shareDetailsVisibleToAll: true,
    scopeRevision: 41,
  });
  await f.owner.refresh();
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    sharing: { permission: "view", scopeRevision: 41 },
    rows: [{ id: id(30) }],
  });
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "clears all private sharing state on %s after a known commit",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async ({ operation }) => {
      if (operation === "budget-invitation-cancel.mutate") return receipt;
      throw platformError(code);
    });
    await expect(f.owner.cancel(command)).resolves.toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      sharing: null,
      rows: [],
      pending: [],
      refreshError: { code },
    });
    expect(f.records.size).toBe(0);
  },
);
it("preserves confirmed conflicts with exact expected versions and fresh rows", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate")
      throw platformError("version_conflict");
    const next = sharingInvitationsFixture();
    next.invitations[0]!.version = 4;
    return { ...next, scopeRevision: 9 };
  });
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "version_conflict",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    conflicts: [{ command, error: { code: "version_conflict" } }],
    rows: [{ version: 4 }],
  });
  expect(f.records.size).toBe(0);
  expect(() => f.owner.dismissConflict("invalid")).toThrow();
  f.owner.dismissConflict(command.requestId);
  expect(f.owner.getSnapshot().conflicts).toEqual([]);
});
it("refuses changed exact intent and another unresolved command for the same invitation", async () => {
  const f = setup([command]);
  await f.owner.refresh();
  await expect(
    f.owner.cancel({ ...command, expectedVersion: 2 }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.owner.cancel({ ...command, requestId: id(1001) }),
  ).rejects.toMatchObject({ code: "retry_later" });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
it("keeps malformed receipts uncertain, with no private diagnostics or automatic retry", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "budget-invitation-cancel.mutate"
      ? {
          ...receipt,
          invitationId: id(31),
          privateDetail: "synthetic-private-detail",
        }
      : sharingInvitationsFixture(),
  );
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [{ command, status: "uncertain" }],
    rows: [{ id: id(30) }],
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "synthetic-private-detail",
  );
  expect(f.records.size).toBe(1);
  expect(f.transport.execute).toHaveBeenCalledTimes(3);
});
it("surfaces storage failure before dispatch and permits a later explicit attempt", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.put.mockImplementationOnce(() => {
    throw new Error("synthetic storage failure");
  });
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  await f.owner.cancel(command);
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
});
it("does not replace known success when journal removal fails and retries cleanup independently", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.remove.mockImplementationOnce(() => {
    throw new Error("storage unavailable");
  });
  await expect(f.owner.cancel(command)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    recoveryError: true,
    status: "ready",
  });
  expect(f.records.size).toBe(1);
  f.owner.recover();
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    recoveryError: false,
  });
  expect(f.records.size).toBe(0);
  expect(f.transport.execute).toHaveBeenCalledTimes(3);
});
it("retains corruption without dispatch, deletion or leaking storage diagnostics", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.read.mockImplementation(() => {
    throw new Error("synthetic storage detail");
  });
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "synthetic storage detail",
  );
  expect(f.journal.remove).not.toHaveBeenCalled();
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
it.each(["foreign", "changed"] as const)(
  "refuses %s recovery records",
  async (kind) => {
    const f = setup([command]);
    f.journal.read.mockReturnValue([
      {
        ...command,
        ...(kind === "foreign" ? { budgetId: id(90) } : { expectedVersion: 9 }),
      },
    ]);
    f.owner.recover();
    expect(f.owner.getSnapshot().recoveryError).toBe(true);
    await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.transport.execute).not.toHaveBeenCalled();
  },
);
it("drains a read that began before cancellation before acquiring its post-commit list", async () => {
  const f = setup([command]),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  await old;
  expect(f.owner.getSnapshot()).toMatchObject({
    sharing: { scopeRevision: 8, invitations: [] },
    refreshRequired: false,
  });
  held.resolve({ ...sharingInvitationsFixture(), scopeRevision: 100 });
  await Promise.resolve();
  expect(f.owner.getSnapshot().sharing?.scopeRevision).toBe(8);
});
it("rejects reentrant stale acknowledgement and keeps the announced budget floor", async () => {
  const f = setup();
  let raised = false;
  let reentrant: Promise<void> | undefined;
  const stop = f.owner.subscribe(() => {
    if (!raised && f.owner.getSnapshot().status === "ready") {
      raised = true;
      reentrant = f.owner.refresh(9);
      expect(f.owner.getSnapshot().sharing).toBeNull();
    }
  });
  const pending = f.owner.refresh();
  await expect(pending).rejects.toMatchObject({ code: "retry_later" });
  expect(reentrant).toBe(pending);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
  });
  stop();
  f.setCurrent({ ...sharingInvitationsFixture(), scopeRevision: 9 });
  await f.owner.refresh();
  expect(f.owner.getSnapshot().sharing?.scopeRevision).toBe(9);
});
it("installs fresh read ownership before notifying a loading observer", async () => {
  const f = setup();
  await f.owner.refresh();
  f.setCurrent({ ...sharingInvitationsFixture(), scopeRevision: 9 });
  let observed: Promise<void> | undefined;
  const stop = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "loading")
      observed = f.owner.refresh(9);
  });
  const pending = f.owner.refresh(9);
  expect(observed).toBe(pending);
  await pending;
  stop();
  expect(f.transport.execute).toHaveBeenCalledTimes(2);
});
it("captures command ownership before reentrant cancellation from a saving observer", async () => {
  const f = setup();
  await f.owner.refresh();
  let observed: Promise<unknown> | undefined;
  const stop = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending[0]?.status === "saving")
      observed = f.owner.cancel(command);
  });
  const pending = f.owner.cancel(command);
  expect(observed).toBe(pending);
  await pending;
  stop();
  expect(f.transport.execute).toHaveBeenCalledTimes(3);
});
it("keeps a new realtime budget floor while cancellation is saving", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "budget-invitation-cancel.mutate"
      ? held.promise
      : { ...sharingInvitationsFixture(), scopeRevision: 8, invitations: [] },
  );
  const pending = f.owner.cancel(command);
  await expect(f.owner.refresh(10)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot().sharing).toBeNull();
  held.resolve(receipt);
  await pending;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
    refreshError: { code: "retry_later" },
  });
});
it("preserves durable intent and suppresses late results after account lifetime retirement", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async () => held.promise);
  const pending = expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(2));
  f.lifetime.abort();
  await pending;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    sharing: null,
    rows: [],
    pending: [],
    conflicts: [],
  });
  expect(f.records.size).toBe(1);
  held.resolve(receipt);
  await Promise.resolve();
  expect(f.owner.getSnapshot().status).toBe("closed");
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(() => f.owner.recover()).toThrow();
});
it("invalidates pending reads immediately and permits a fresh explicit read", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  f.owner.invalidate(platformError("denied"));
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "denied",
    sharing: null,
  });
  await f.owner.refresh();
  await old;
  held.resolve(sharingInvitationsFixture());
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it("sanitizes explicit invalidation and rejects invalid command, request and revision inputs", async () => {
  const f = setup();
  f.owner.invalidate(new Error("private failure"));
  expect(f.owner.getSnapshot().refreshError).toEqual(
    platformError("retry_later"),
  );
  await f.owner.refresh();
  for (const raw of [
    null,
    { ...command, budgetId: id(90) },
    { ...command, token: "private" },
  ])
    await expect(f.owner.cancel(raw)).rejects.toMatchObject({
      code: "invalid_input",
    });
  for (const requestId of ["invalid", id(90)])
    await expect(f.owner.retry(requestId)).rejects.toMatchObject({
      code: "invalid_input",
    });
  for (const revision of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
    await expect(f.owner.refresh(revision)).rejects.toMatchObject({
      code: "invalid_input",
    });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
it("refuses cancellation without a current owner list", async () => {
  const f = setup();
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "denied",
  });
  f.setCurrent({
    ...sharingInvitationsFixture(),
    permission: "edit",
    shareDetailsVisibleToAll: true,
  });
  await f.owner.refresh();
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "denied",
  });
  expect(f.journal.put).not.toHaveBeenCalled();
});
it("rejects unsupported mode and foreign budget input before journal effects", () => {
  const f = setup();
  f.journal.read.mockClear();
  for (const extra of [
    { context: { ...f.context, mode: "local" as const } },
    { budgetId: "invalid" },
  ])
    expect(() =>
      createBudgetInvitationCancelSession({
        context: f.context,
        lifetime: f.lifetime.signal,
        budgetId: id(20),
        data: f.data,
        journal: f.journal,
        ...extra,
      }),
    ).toThrow();
  expect(f.journal.read).not.toHaveBeenCalled();
});
it("honors an already retired lifetime before recovery or transport", async () => {
  const f = setup();
  f.journal.read.mockClear();
  const lifetime = new AbortController();
  lifetime.abort();
  const owner = createBudgetInvitationCancelSession({
    context: f.context,
    lifetime: lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journal: f.journal,
  });
  const listener = vi.fn(),
    stop = owner.subscribe(listener);
  expect(owner.getSnapshot().status).toBe("closed");
  await expect(owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  owner.dispose();
  owner.invalidate(null);
  stop();
  expect(listener).not.toHaveBeenCalled();
  expect(f.journal.read).not.toHaveBeenCalled();
});
it("keeps immutable commands and scope when the caller changes its input", async () => {
  const f = setup(),
    context = { ...f.context };
  const owner = createBudgetInvitationCancelSession({
    context,
    lifetime: f.lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journal: f.journal,
  });
  cleanups.push(owner.dispose);
  context.userId = id(99);
  await owner.refresh();
  const mutable = { ...command };
  const pending = owner.cancel(mutable);
  mutable.invitationId = id(99);
  expect(Object.isFrozen(owner.getSnapshot().pending[0]?.command)).toBe(true);
  await pending;
  expect(f.transport.execute.mock.calls[1]![0]).toMatchObject({
    context: f.context,
    request: command,
  });
});
it("recovers a real browser journal after an interrupted owner is replaced", async () => {
  const f = setup(),
    values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => {
      values.clear();
    },
  };
  const create = (journal: BudgetInvitationCancelJournal) =>
    createBudgetInvitationCancelSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      budgetId: id(20),
      data: f.data,
      journal,
    });
  const journal = createBrowserBudgetInvitationCancelJournal(
    storage,
    "a".repeat(20),
    f.context,
    id(20),
  );
  journal.put(command);
  const owner = create(journal);
  owner.dispose();
  const replacement = create(
    createBrowserBudgetInvitationCancelJournal(
      storage,
      "a".repeat(20),
      { ...f.context, generation: f.context.generation + 1 },
      id(20),
    ),
  );
  cleanups.push(replacement.dispose);
  expect(replacement.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  await replacement.retry(command.requestId);
  expect(storage.length).toBe(0);
});

it("keeps a timed-out cancellation durable and allows only an explicit exact retry", async () => {
  const f = setup();
  await f.owner.refresh();
  vi.useFakeTimers();
  f.transport.execute.mockImplementation(async ({ operation, dispatched }) => {
    if (operation === "budget-invitation-cancel.mutate") {
      dispatched();
      return new Promise(() => {});
    }
    return sharingInvitationsFixture();
  });
  const outcome = expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await vi.advanceTimersByTimeAsync(1001);
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [{ command, status: "uncertain" }],
    rows: [{ id: id(30) }],
  });
  expect(f.records.size).toBe(1);
  expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
});
it("retires a confirmed refusal while preserving current pending invitation rows", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate")
      throw platformError("denied");
    return sharingInvitationsFixture();
  });
  await expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "denied",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    rows: [{ id: id(30) }],
  });
  expect(f.records.size).toBe(0);
});
it("reconciles independent concurrent cancellations only after all dispatched writes settle", async () => {
  const f = setup(),
    first = deferredAuth<unknown>(),
    second = deferredAuth<unknown>();
  const current = sharingInvitationsFixture();
  current.invitations.push({ ...current.invitations[0]!, id: id(31) });
  f.setCurrent(current);
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation, request }) => {
    if (operation === "budget-invitation-cancel.mutate")
      return (request as { invitationId: string }).invitationId === id(30)
        ? first.promise
        : second.promise;
    return { ...current, invitations: [], scopeRevision: 9 };
  });
  const a = f.owner.cancel(command),
    other = { ...command, requestId: id(1001), invitationId: id(31) },
    b = f.owner.cancel(other);
  expect(f.owner.getSnapshot().rows).toEqual([]);
  first.resolve(receipt);
  await a;
  expect(f.owner.getSnapshot()).toMatchObject({
    refreshRequired: true,
    sharing: null,
    pending: [{ command: other, status: "saving" }],
  });
  second.resolve({
    ...receipt,
    requestId: other.requestId,
    invitationId: other.invitationId,
    scopeRevision: 9,
  });
  await b;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    sharing: { scopeRevision: 9 },
    pending: [],
    refreshRequired: false,
  });
  expect(
    f.transport.execute.mock.calls.filter(
      ([call]) => call.operation === "budget-sharing-invitations.read",
    ),
  ).toHaveLength(2);
});
it("refuses a mismatched receipt even through an injected data port", async () => {
  const f = setup();
  const owner = createBudgetInvitationCancelSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    budgetId: id(20),
    journal: f.journal,
    data: {
      readBudgetSharingInvitations: f.data.readBudgetSharingInvitations,
      cancelBudgetInvitation: async () => ({ ...receipt, actorId: id(99) }),
    },
  });
  cleanups.push(owner.dispose);
  await owner.refresh();
  await expect(owner.cancel(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
});
it("keeps a known committed result when a subscriber retires during its publication", async () => {
  const f = setup();
  await f.owner.refresh();
  let sawSaving = false;
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending.length) sawSaving = true;
    else if (sawSaving && !f.owner.getSnapshot().closed) f.lifetime.abort();
  });
  await expect(f.owner.cancel(command)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    sharing: null,
    pending: [],
  });
  expect(f.records.size).toBe(0);
});
it("refuses acknowledgement when a ready observer retires its scope", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "ready") f.lifetime.abort();
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    sharing: null,
  });
});

it("retires safely timed-out intent when transport has not dispatched the cancellation", async () => {
  const f = setup();
  await f.owner.refresh();
  vi.useFakeTimers();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "budget-invitation-cancel.mutate")
      return new Promise(() => {});
    return sharingInvitationsFixture();
  });
  const outcome = expect(f.owner.cancel(command)).rejects.toMatchObject({
    code: "retry_later",
  });
  await vi.advanceTimersByTimeAsync(1001);
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    rows: [{ id: id(30) }],
  });
  expect(f.records.size).toBe(0);
});
