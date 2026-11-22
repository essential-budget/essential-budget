import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetInvitationWriteSession } from "../src/budget-invitation-write-session.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { sharingInvitationsFixture } from "./budget-sharing-invitations-fixture.js";
import {
  invitationIssueCommand as issue,
  invitationIssueReceipt as issued,
  invitationRoleCommand as role,
  invitationRoleReceipt as changed,
  invitationBindCommand as bind,
  invitationBindReceipt as bound,
} from "./budget-invitation-writes-fixture.js";
import {
  invitationWriteCases,
  invitationWriteSessionFixture as fixture,
} from "./budget-invitation-write-session-fixture.js";
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((dispose) => dispose());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function setup(...args: Parameters<typeof fixture>) {
  const f = fixture(...args);
  cleanups.push(f.dispose);
  return f;
}

it.each(["role", "bind"] as const)(
  "refuses binding/role overlap while %s is unresolved",
  async (kind) => {
    const command = kind === "bind" ? bind : role;
    const f = setup(kind, [command]);
    await f.owner.refresh();
    await expect(
      f.owner.mutate(kind === "bind" ? role : bind),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.journal.read()).toEqual([command]);
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
  },
);
it("retains binding and issuance records when their request IDs conflict", async () => {
  const other = { ...issue, requestId: bind.requestId };
  const f = setup("bind", [bind, other]);
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  await f.owner.refresh();
  await expect(f.owner.retry(bind.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.journals.bind.read()).toEqual([bind]);
  expect(f.journals.issue.read()).toEqual([other]);
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
it("retries binding cleanup without erasing another kind's pending request", async () => {
  const f = setup("bind");
  await f.owner.refresh();
  const remove = vi
    .spyOn(f.journals.bind, "remove")
    .mockImplementationOnce(() => {
      throw new Error("Synthetic cleanup failure");
    });
  await expect(f.owner.mutate(bind)).resolves.toEqual(bound);
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  const other = { ...role, requestId: bind.requestId };
  f.journals.role.put(other);
  remove.mockRestore();
  f.owner.recover();
  expect(f.journals.bind.read()).toEqual([]);
  expect(f.journals.role.read()).toEqual([other]);
  expect(f.owner.getSnapshot().pending).toEqual([
    { command: other, status: "uncertain" },
  ]);
});
it("refuses another command kind injected through binding recovery without deleting it", async () => {
  const f = setup("bind");
  f.owner.dispose();
  const remove = vi.spyOn(f.journals.bind, "remove");
  Object.defineProperty(f.journals.bind, "read", { value: () => [role] });
  const owner = createBudgetInvitationWriteSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journals: f.journals,
  });
  cleanups.push(owner.dispose);
  expect(owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
  });
  await owner.refresh();
  await expect(owner.mutate(bind)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(remove).not.toHaveBeenCalled();
});
it("captures the binding journal port before a caller replaces it", async () => {
  const f = setup("bind"),
    replacement = { read: vi.fn(() => []), put: vi.fn(), remove: vi.fn() };
  f.journals.bind = replacement;
  await f.owner.refresh();
  await expect(f.owner.mutate(bind)).resolves.toEqual(bound);
  for (const method of [replacement.read, replacement.put, replacement.remove])
    expect(method).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([]);
});

describe.each(invitationWriteCases)(
  "scoped invitation $kind ownership",
  ({ kind, command, receipt, operation }) => {
    it("persists before dispatch, deduplicates exact calls and reads current state after success", async () => {
      const f = setup(kind),
        held = deferredAuth<unknown>();
      await f.owner.refresh();
      const before = f.getCurrent();
      f.respond(async (call) => {
        if (call.operation === operation) {
          expect(f.journal.read()).toEqual([command]);
          return held.promise;
        }
        return f.getCurrent();
      });
      const pending = f.owner.mutate(command);
      expect(f.owner.mutate({ ...command })).toBe(pending);
      expect(f.owner.getSnapshot().pending).toEqual([
        { command, status: "saving" },
      ]);
      expect(f.owner.getSnapshot().rows).toEqual(
        kind === "issue"
          ? []
          : kind === "role"
            ? [{ ...before.invitations[0]!, role: command.role }]
            : before.invitations,
      );
      await vi.waitFor(() =>
        expect(f.transport.execute).toHaveBeenCalledTimes(2),
      );
      f.setCurrent(f.after(receipt));
      held.resolve(receipt);
      await expect(pending).resolves.toEqual(receipt);
      expect(f.journal.read()).toEqual([]);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        rows: f.getCurrent().invitations,
        pending: [],
        refreshRequired: false,
      });
      expect(
        f.transport.execute.mock.calls.map(([call]) => call.operation),
      ).toEqual([
        "budget-sharing-invitations.read",
        operation,
        "budget-sharing-invitations.read",
      ]);
    });
    it("recovers exact intent without automatic dispatch or optimistic rows", async () => {
      const f = setup(kind, [command]);
      expect(f.transport.execute).not.toHaveBeenCalled();
      expect(f.owner.getSnapshot().pending).toEqual([
        { command, status: "uncertain" },
      ]);
      await f.owner.refresh();
      expect(f.owner.getSnapshot().rows).toEqual(f.getCurrent().invitations);
      await expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
      expect(f.journal.read()).toEqual([]);
    });
    it("keeps original uncertainty through denied replay and separately reads current permission", async () => {
      const f = setup(kind, [command]);
      f.setCurrent({
        ...f.getCurrent(),
        permission: "edit",
        shareDetailsVisibleToAll: true,
      });
      f.respond(async (call) => {
        if (call.operation === operation) throw platformError("denied");
        return f.getCurrent();
      });
      await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: command.requestId,
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { permission: "edit" },
        pending: [
          { command, status: "uncertain", retryError: { code: "denied" } },
        ],
      });
      expect(f.journal.read()).toEqual([command]);
      await expect(
        f.owner.mutate({ ...command, requestId: id(999) }),
      ).rejects.toMatchObject({ code: "denied" });
    });
    it.each(["denied", "unauthenticated", "membership_required"] as const)(
      "retires a known new %s refusal and clears unavailable private rows",
      async (code) => {
        const f = setup(kind);
        await f.owner.refresh();
        f.respond(async () => {
          throw platformError(code);
        });
        await expect(f.owner.mutate(command)).rejects.toMatchObject({ code });
        expect(f.journal.read()).toEqual([]);
        expect(f.owner.getSnapshot()).toMatchObject({
          status: "denied",
          sharing: null,
          rows: [],
          pending: [],
          refreshRequired: true,
        });
      },
    );
    it("retains exact conflict intent for review without inventing current state", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      f.respond(async (call) => {
        if (call.operation === operation)
          throw platformError("version_conflict");
        return f.getCurrent();
      });
      await expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "version_conflict",
      });
      expect(f.owner.getSnapshot().conflicts).toEqual([
        {
          command,
          error: platformError("version_conflict", command.requestId),
        },
      ]);
      expect(f.journal.read()).toEqual([]);
      await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
        code: "invalid_input",
      });
      f.owner.dismissConflict(command.requestId);
      expect(f.owner.getSnapshot().conflicts).toEqual([]);
    });
    it("refuses changed request reuse and another unresolved command for the same target", async () => {
      const f = setup(kind, [command]);
      await f.owner.refresh();
      await expect(
        f.owner.mutate({ ...command, role: "owner" }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await expect(
        f.owner.mutate({ ...command, requestId: id(999) }),
      ).rejects.toMatchObject({ code: "retry_later" });
      expect(f.journal.read()).toEqual([command]);
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
    });
    it("keeps malformed/private committed replies uncertain without automatic retry", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      f.respond(async (call) =>
        call.operation === operation
          ? { ...receipt, blocked: true }
          : f.getCurrent(),
      );
      await expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.journal.read()).toEqual([command]);
      expect(f.owner.getSnapshot()).toMatchObject({
        pending: [{ command, status: "uncertain" }],
        rows: f.getCurrent().invitations,
      });
      expect(
        f.transport.execute.mock.calls.filter(
          ([call]) => call.operation === operation,
        ),
      ).toHaveLength(1);
    });
    it("surfaces persistence failure before dispatch and permits later explicit recovery", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      const put = vi.spyOn(f.journal, "put").mockImplementation(() => {
        throw new Error("Synthetic private storage failure");
      });
      await expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().recoveryError).toBe(true);
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
      put.mockRestore();
      f.owner.recover();
      await expect(f.owner.mutate(command)).resolves.toEqual(receipt);
    });
    it("preserves known success when cleanup fails and retries only storage cleanup", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      const remove = vi.spyOn(f.journal, "remove").mockImplementation(() => {
        throw new Error("Synthetic private cleanup failure");
      });
      await expect(f.owner.mutate(command)).resolves.toEqual(receipt);
      expect(f.journal.read()).toEqual([command]);
      expect(f.owner.getSnapshot()).toMatchObject({
        pending: [],
        recoveryError: true,
        status: "ready",
      });
      const calls = f.transport.execute.mock.calls.length;
      remove.mockRestore();
      f.owner.recover();
      expect(f.journal.read()).toEqual([]);
      expect(f.owner.getSnapshot().recoveryError).toBe(false);
      expect(f.transport.execute).toHaveBeenCalledTimes(calls);
    });
    it("preserves corrupt durable bytes and blocks writes without leaking diagnostics", async () => {
      const f = setup(kind, [command]);
      const key = f.storage.key(0)!;
      f.storage.setItem(key, "private-corrupt-json");
      f.owner.recover();
      await f.owner.refresh();
      await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().recoveryError).toBe(true);
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
        "private-corrupt-json",
      );
      expect(f.storage.getItem(key)).toBe("private-corrupt-json");
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
    });
    it("keeps newer observed identity, role, permission and revision after historical success", async () => {
      const f = setup(kind, [command]);
      const row = {
        ...sharingInvitationsFixture().invitations[0]!,
        id: id(31),
        role: "owner" as const,
        version: 9,
      };
      f.setCurrent({
        ...f.getCurrent(),
        scopeRevision: 10,
        permission: "edit",
        shareDetailsVisibleToAll: true,
        invitations: [row],
      });
      await f.owner.refresh();
      f.respond(async (call) =>
        call.operation === operation ? receipt : f.getCurrent(),
      );
      await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 10, permission: "edit" },
        rows: [row],
        pending: [],
      });
      f.setCurrent({ ...f.getCurrent(), scopeRevision: 9 });
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().rows).toEqual([]);
    });
    it("drains earlier reads before acquiring the post-confirmation snapshot", async () => {
      const f = setup(kind, [command]),
        old = deferredAuth<unknown>();
      let reads = 0;
      f.respond(async (call) => {
        if (call.operation === operation) return receipt;
        reads++;
        return reads === 1
          ? old.promise
          : { ...f.after(receipt), scopeRevision: 9 };
      });
      const earlier = f.owner.refresh().catch((error) => error);
      await vi.waitFor(() => expect(reads).toBe(1));
      await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
      await earlier;
      old.resolve(f.getCurrent());
      expect(reads).toBe(2);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 9 },
        pending: [],
      });
    });
    it("keeps an invalidation floor announced while saving", async () => {
      const f = setup(kind),
        held = deferredAuth<unknown>();
      await f.owner.refresh();
      f.respond(async (call) =>
        call.operation === operation
          ? held.promise
          : { ...f.after(receipt), scopeRevision: 12 },
      );
      const pending = f.owner.mutate(command);
      await vi.waitFor(() =>
        expect(f.transport.execute).toHaveBeenCalledTimes(2),
      );
      await expect(f.owner.refresh(12)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().sharing).toBeNull();
      held.resolve(receipt);
      await expect(pending).resolves.toEqual(receipt);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 12 },
        pending: [],
      });
    });
    it("rejects reentrant stale publication and permits a later read at the announced floor", async () => {
      const f = setup(kind);
      let raised = false;
      f.owner.subscribe(() => {
        if (!raised && f.owner.getSnapshot().status === "ready") {
          raised = true;
          void f.owner.refresh(9).catch(() => {});
        }
      });
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().rows).toEqual([]);
      f.setCurrent({ ...f.getCurrent(), scopeRevision: 9 });
      await f.owner.refresh();
      expect(f.owner.getSnapshot().sharing?.scopeRevision).toBe(9);
    });
    it("captures pending ownership before a saving observer submits the same command", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      let reentered: Promise<unknown> | undefined;
      f.owner.subscribe(() => {
        if (!reentered && f.owner.getSnapshot().pending[0]?.status === "saving")
          reentered = f.owner.mutate(command);
      });
      const pending = f.owner.mutate(command);
      expect(reentered).toBe(pending);
      await pending;
      expect(
        f.transport.execute.mock.calls.filter(
          ([call]) => call.operation === operation,
        ),
      ).toHaveLength(1);
    });
    it("retains intent and suppresses late replies after actual account lifetime retirement", async () => {
      const f = setup(kind),
        held = deferredAuth<unknown>();
      await f.owner.refresh();
      f.respond(async () => held.promise);
      const pending = f.owner.mutate(command);
      const rejected = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      await vi.waitFor(() =>
        expect(f.transport.execute).toHaveBeenCalledTimes(2),
      );
      const listener = f.watch();
      f.lifetime.abort();
      await rejected;
      held.resolve(receipt);
      expect(f.journal.read()).toEqual([command]);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "closed",
        rows: [],
        pending: [],
        sharing: null,
      });
      const count = listener.mock.calls.length;
      await Promise.resolve();
      expect(listener).toHaveBeenCalledTimes(count);
      await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
        code: "cancelled",
      });
    });
    it("retains a known commit if a subscriber retires during its publication", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      let saving = false;
      f.owner.subscribe(() => {
        const state = f.owner.getSnapshot();
        if (state.pending.length) saving = true;
        else if (saving && state.refreshRequired) f.lifetime.abort();
      });
      await expect(f.owner.mutate(command)).resolves.toEqual(receipt);
      expect(f.owner.getSnapshot().status).toBe("closed");
      expect(f.journal.read()).toEqual([]);
    });
    it("keeps known success separate from a failed current read", async () => {
      const f = setup(kind);
      await f.owner.refresh();
      f.respond(async (call) => {
        if (call.operation === operation) return receipt;
        throw platformError("retry_later");
      });
      await expect(f.owner.mutate(command)).resolves.toEqual(receipt);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        sharing: null,
        pending: [],
        refreshRequired: true,
        refreshError: { code: "retry_later" },
      });
      expect(f.journal.read()).toEqual([]);
    });
    it("validates command, budget, recovery ID and revision inputs before dispatch", async () => {
      const f = setup(kind);
      await expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "denied",
      });
      await f.owner.refresh();
      for (const value of [
        null,
        { ...command, actorId: id(2) },
        { ...command, budgetId: id(21) },
      ])
        await expect(f.owner.mutate(value)).rejects.toMatchObject({
          code: "invalid_input",
        });
      for (const requestId of ["invalid", id(999)])
        await expect(f.owner.retry(requestId)).rejects.toMatchObject({
          code: "invalid_input",
        });
      expect(() => f.owner.dismissConflict("invalid")).toThrow();
      await expect(f.owner.refresh(-1)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
    });
    it("captures immutable scope and command input", async () => {
      const f = setup(kind),
        held = deferredAuth<unknown>();
      await f.owner.refresh();
      const original = { ...f.context };
      f.respond(async (call) =>
        call.operation === operation ? held.promise : f.after(receipt),
      );
      const mutable = { ...command };
      const pending = f.owner.mutate(mutable);
      if (mutable.command === "budget-invitation.bind")
        mutable.expectedVersion = 2;
      else mutable.role = "owner";
      f.context.userId = id(2);
      f.context.instanceId = id(92);
      await vi.waitFor(() =>
        expect(f.transport.execute).toHaveBeenCalledTimes(2),
      );
      expect(f.transport.execute.mock.calls[1]![0]).toMatchObject({
        context: original,
        request: command,
      });
      held.resolve(receipt);
      await expect(pending).resolves.toEqual(receipt);
    });
    it("keeps a dispatched timeout durable and allows only explicit exact retry", async () => {
      vi.useFakeTimers();
      const f = setup(kind),
        held = deferredAuth<unknown>();
      await f.owner.refresh();
      let slow = true;
      f.respond(async (call) =>
        call.operation === operation
          ? slow
            ? held.promise
            : receipt
          : f.after(receipt),
      );
      const pending = expect(f.owner.mutate(command)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      expect(f.journal.read()).toEqual([command]);
      slow = false;
      await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
      held.resolve(receipt);
      expect(vi.getTimerCount()).toBe(0);
    });
  },
);

it.each(["issue", "role", "bind"] as const)(
  "refuses overlapping cross-kind targets while %s intent is unresolved",
  async (kind) => {
    const command = kind === "issue" ? issue : kind === "role" ? role : bind;
    const f = setup(kind, [command]);
    f.setCurrent({ ...sharingInvitationsFixture(), scopeRevision: 0 });
    await f.owner.refresh();
    await expect(
      f.owner.mutate(kind === "issue" ? role : issue),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
  },
);
it("refuses conflicting request IDs across journal kinds without deleting either record", async () => {
  const f = setup("issue", [issue, { ...role, requestId: issue.requestId }]);
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  await f.owner.refresh();
  await expect(f.owner.retry(issue.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.journals.issue.read()).toEqual([issue]);
  expect(f.journals.role.read()).toEqual([
    { ...role, requestId: issue.requestId },
  ]);
});
it("retries cleanup only in the confirmed command's journal", async () => {
  const f = setup("issue");
  await f.owner.refresh();
  const remove = vi.spyOn(f.journals.issue, "remove").mockImplementation(() => {
    throw new Error("Synthetic unavailable storage");
  });
  await f.owner.mutate(issue);
  f.journals.role.put({ ...role, requestId: issue.requestId });
  remove.mockRestore();
  f.owner.recover();
  expect(f.journals.issue.read()).toEqual([]);
  expect(f.journals.role.read()).toEqual([
    { ...role, requestId: issue.requestId },
  ]);
  expect(f.owner.getSnapshot().pending).toEqual([
    { command: { ...role, requestId: issue.requestId }, status: "uncertain" },
  ]);
});
it("allows independent mixed targets and refreshes after all writes settle", async () => {
  const f = setup("role"),
    first = deferredAuth<unknown>(),
    second = deferredAuth<unknown>();
  await f.owner.refresh();
  const newIssue = { ...issue, email: "different@example.invalid" },
    newReceipt = {
      ...issued,
      ...newIssue,
      invitationId: id(31),
      scopeRevision: 3,
    };
  f.respond(async (call) =>
    call.operation === "budget-invitation-role.mutate"
      ? first.promise
      : call.operation === "budget-invitation-issue.mutate"
        ? second.promise
        : f.getCurrent(),
  );
  const changing = f.owner.mutate(role),
    issuing = f.owner.mutate(newIssue);
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(3));
  first.resolve(changed);
  await expect(changing).resolves.toEqual(changed);
  f.setCurrent({
    ...f.after(newReceipt),
    invitations: [
      f.after(changed).invitations[0]!,
      f.after(newReceipt).invitations[0]!,
    ],
  });
  second.resolve(newReceipt);
  await expect(issuing).resolves.toEqual(newReceipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    sharing: { scopeRevision: 3 },
    pending: [],
    rows: f.getCurrent().invitations,
  });
  expect(f.journals.issue.read()).toEqual([]);
  expect(f.journals.role.read()).toEqual([]);
});
it("refuses unsupported mode before journal effects and honors already retired lifetimes", async () => {
  const f = setup("issue");
  f.owner.dispose();
  const read = vi.spyOn(f.journals.issue, "read");
  await expect(
    Promise.resolve().then(() =>
      createBudgetInvitationWriteSession({
        context: { ...f.context, mode: "local" },
        lifetime: f.lifetime.signal,
        budgetId: id(20),
        data: f.data,
        journals: f.journals,
      }),
    ),
  ).rejects.toEqual(platformError("capability_unavailable"));
  const lifetime = new AbortController();
  lifetime.abort();
  const owner = createBudgetInvitationWriteSession({
    context: f.context,
    lifetime: lifetime.signal,
    budgetId: id(20),
    data: f.data,
    journals: f.journals,
  });
  expect(read).not.toHaveBeenCalled();
  expect(owner.getSnapshot().status).toBe("closed");
  await expect(owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  owner.dispose();
});
it.each(["issue", "role", "bind"] as const)(
  "rechecks exact %s receipts from an injected data port",
  async (kind) => {
    const f = setup(kind);
    f.owner.dispose();
    const owner = createBudgetInvitationWriteSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      budgetId: id(20),
      journals: f.journals,
      data: {
        readBudgetSharingInvitations: async () => f.getCurrent(),
        issueBudgetInvitation: async () => ({ ...issued, actorId: id(2) }),
        setBudgetInvitationRole: async () => ({ ...changed, actorId: id(2) }),
        bindBudgetInvitation: async () => ({ ...bound, actorId: id(4) }),
      },
    });
    cleanups.push(owner.dispose);
    await owner.refresh();
    await expect(
      owner.mutate(kind === "issue" ? issue : kind === "role" ? role : bind),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    expect(owner.getSnapshot().pending[0]?.status).toBe("uncertain");
  },
);

it.each(["issue", "role", "bind"] as const)(
  "recovers a real %s journal after a lost response and owner replacement",
  async (kind) => {
    const f = setup(kind);
    await f.owner.refresh();
    let lost = true;
    f.respond(async (call) => {
      if (call.operation === f.operation) {
        f.setCurrent(f.after(f.receipt));
        if (lost) {
          lost = false;
          throw new Error("Synthetic committed reply lost");
        }
        return f.receipt;
      }
      return f.getCurrent();
    });
    await expect(f.owner.mutate(f.command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.owner.dispose();
    const next = createBudgetInvitationWriteSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      budgetId: id(20),
      data: f.data,
      journals: f.journals,
    });
    cleanups.push(next.dispose);
    expect(next.getSnapshot().pending).toEqual([
      { command: f.command, status: "uncertain" },
    ]);
    await next.refresh();
    expect(next.getSnapshot().rows).toEqual(f.getCurrent().invitations);
    await expect(next.retry(f.command.requestId)).resolves.toEqual(f.receipt);
    expect(f.journal.read()).toEqual([]);
    expect(next.getSnapshot().pending).toEqual([]);
  },
);
it.each(["foreign-budget", "wrong-kind"] as const)(
  "refuses %s data returned by an injected journal without deleting it",
  async (corruption) => {
    const f = setup("issue");
    f.owner.dispose();
    const remove = vi.spyOn(f.journals.issue, "remove");
    const raw =
      corruption === "foreign-budget" ? { ...issue, budgetId: id(21) } : role;
    Object.defineProperty(f.journals.issue, "read", { value: () => [raw] });
    const owner = createBudgetInvitationWriteSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      budgetId: id(20),
      data: f.data,
      journals: f.journals,
    });
    cleanups.push(owner.dispose);
    expect(owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      pending: [],
    });
    await owner.refresh();
    await expect(owner.mutate(issue)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(remove).not.toHaveBeenCalled();
  },
);
it("captures journal ports before a caller replaces its journal object", async () => {
  const f = setup("issue"),
    replacement = { read: vi.fn(() => []), put: vi.fn(), remove: vi.fn() };
  f.journals.issue = replacement;
  await f.owner.refresh();
  await expect(f.owner.mutate(issue)).resolves.toEqual(issued);
  for (const method of [replacement.read, replacement.put, replacement.remove])
    expect(method).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([]);
});
it("invalidates private rows immediately and sanitizes read failure before explicit retry", async () => {
  const f = setup("role");
  await f.owner.refresh();
  f.owner.invalidate(new Error("Synthetic private backend detail"));
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
    rows: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "Synthetic private backend detail",
  );
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
