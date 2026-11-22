import { afterEach, expect, it, vi } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  type BudgetInvitationResponseCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetInvitationResponseSession } from "../src/budget-invitation-response-session.js";
import { createBrowserBudgetInvitationResponseJournal } from "../src/budget-invitation-response-journal.js";
import { createReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import {
  responseCommand as command,
  responseReceipt as receipt,
} from "./budget-invitation-response-fixture.js";
import {
  responseInboxFixture as inbox,
  responseSessionFixture,
} from "./budget-invitation-response-session-fixture.js";
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  vi.useRealTimers();
});
const setup = (recovered: readonly BudgetInvitationResponseCommand[] = []) => {
  const f = responseSessionFixture(recovered);
  cleanups.push(f.dispose);
  return f;
};
it.each([
  ["accept", false],
  ["decline", false],
  ["decline", true],
] as const)(
  "persists %s with blocking %s before dispatch and confirms through a fresh read",
  async (action, blockInviter) => {
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    const input = budgetInvitationResponseCommandSchema.parse({
      ...command,
      action,
      blockInviter,
    });
    const output = budgetInvitationResponseReceiptSchema.parse({
      ...receipt,
      action,
      blockInviter,
      memberVersion: action === "accept" ? 1 : null,
    });
    f.respond(async (call) => {
      if (call.operation === "budget-invitation-response.mutate") {
        expect(f.records.get(input.requestId)).toEqual(input);
        return held.promise;
      }
      return { ...inbox(), scopeRevision: 1, invitations: [] };
    });
    const pending = f.owner.respond(input);
    expect(f.owner.respond({ ...input })).toBe(pending);
    expect(f.owner.getSnapshot()).toMatchObject({
      rows: [],
      inbox: { invitations: [{ id: command.invitationId }] },
      pending: [{ command: input, status: "saving" }],
    });
    await vi.waitFor(() =>
      expect(f.transport.execute).toHaveBeenCalledTimes(2),
    );
    held.resolve(output);
    await expect(pending).resolves.toEqual(output);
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
      "pending-budget-invitations.read",
      "budget-invitation-response.mutate",
      "pending-budget-invitations.read",
    ]);
  },
);
it("recovers without automatic dispatch or optimistic suppression", async () => {
  const f = setup([command]);
  expect(f.owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  expect(f.transport.execute).not.toHaveBeenCalled();
  await f.owner.refresh();
  expect(f.owner.getSnapshot().rows).toHaveLength(1);
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("transport_outcome_unknown", command.requestId),
  );
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot().pending).toEqual([]);
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "version_conflict",
] as const)(
  "preserves uncertainty after a confirmed %s retry and keeps the retry error",
  async (code) => {
    const f = setup([command]);
    f.respond(async (call) => {
      if (call.operation === "budget-invitation-response.mutate")
        throw platformError(code);
      return inbox();
    });
    await expect(f.owner.retry(command.requestId)).rejects.toEqual(
      platformError("transport_outcome_unknown", command.requestId),
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      rows: [{ id: command.invitationId }],
      pending: [{ command, status: "uncertain", retryError: { code } }],
    });
    expect(f.records.get(command.requestId)).toEqual(command);
  },
);
it("retries historical intent without a current offer and preserves newer state", async () => {
  const f = setup([command]),
    latest = inbox();
  latest.scopeRevision = 40;
  latest.invitations[0]!.id = id(35);
  latest.invitations[0]!.role = "owner";
  f.setCurrent(latest);
  await f.owner.refresh();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate" ? receipt : latest,
  );
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [{ id: id(35), role: "owner" }],
    inbox: { scopeRevision: 40 },
    pending: [],
  });
});
it("rejects a regressed refresh after an older historical acknowledgement", async () => {
  const f = setup([command]);
  f.setCurrent({ ...inbox(), scopeRevision: 40 });
  await f.owner.refresh();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? receipt
      : { ...inbox(), scopeRevision: 39 },
  );
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    inbox: null,
    pending: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  f.setCurrent({ ...inbox(), scopeRevision: 41 });
  f.respond(async () => f.getCurrent());
  await f.owner.refresh();
  expect(f.owner.getSnapshot().inbox?.scopeRevision).toBe(41);
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "clears private rows on %s after known success",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.respond(async (call) => {
      if (call.operation === "budget-invitation-response.mutate")
        return receipt;
      throw platformError(code);
    });
    await expect(f.owner.respond(command)).resolves.toEqual(receipt);
    expect(f.records.size).toBe(0);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      inbox: null,
      rows: [],
      pending: [],
      refreshError: { code },
    });
  },
);
it("keeps confirmed role/version conflicts with the original consent and fresh offer", async () => {
  const f = setup();
  await f.owner.refresh();
  const next = inbox();
  next.invitations[0]!.version = 4;
  next.invitations[0]!.role = "owner";
  next.scopeRevision = 9;
  f.respond(async (call) => {
    if (call.operation === "budget-invitation-response.mutate")
      throw platformError("version_conflict");
    return next;
  });
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("version_conflict", command.requestId),
  );
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    conflicts: [{ command, error: { code: "version_conflict" } }],
    rows: [{ role: "owner", version: 4 }],
  });
  expect(f.records.size).toBe(0);
  expect(() => f.owner.dismissConflict("invalid")).toThrow();
  f.owner.dismissConflict(command.requestId);
  expect(f.owner.getSnapshot().conflicts).toEqual([]);
});
it.each([
  { expectedVersion: 2 },
  { expectedRole: "owner" },
  { action: "decline", blockInviter: true },
  { budgetId: id(21) },
])("refuses changed consent under a recovered request %#", async (patch) => {
  const f = setup([command]);
  await f.owner.refresh();
  await expect(f.owner.respond({ ...command, ...patch })).rejects.toEqual(
    platformError("invalid_input"),
  );
  expect(f.records.get(command.requestId)).toEqual(command);
});
it("blocks another unresolved response for the same invitation", async () => {
  const f = setup([command]);
  await f.owner.refresh();
  await expect(
    f.owner.respond({
      ...command,
      requestId: id(1010),
      action: "decline",
      blockInviter: true,
    }),
  ).rejects.toEqual(platformError("retry_later"));
  expect(f.records.size).toBe(1);
});
it.each(["cold", "missing", "foreign-budget"] as const)(
  "refuses new responses without a relevant current offer: %s",
  async (kind) => {
    const f = setup();
    if (kind !== "cold") {
      f.setCurrent(
        kind === "missing" ? { ...inbox(), invitations: [] } : inbox(),
      );
      await f.owner.refresh();
    }
    await expect(
      f.owner.respond({
        ...command,
        ...(kind === "foreign-budget" ? { budgetId: id(21) } : {}),
      }),
    ).rejects.toEqual(platformError("denied"));
    expect(f.journal.put).not.toHaveBeenCalled();
  },
);
it.each([
  null,
  {},
  { ...command, blockInviter: true },
  { ...command, actorId: id(1) },
  { ...command, expectedRole: "administrator" },
])("refuses malformed state commands before persistence %#", async (raw) => {
  const f = setup();
  await f.owner.refresh();
  await expect(f.owner.respond(raw)).rejects.toEqual(
    platformError("invalid_input"),
  );
  expect(f.journal.put).not.toHaveBeenCalled();
});
it("does not hide an offer when stale version or role consent is sent", async () => {
  for (const patch of [{ expectedVersion: 2 }, { expectedRole: "owner" }]) {
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    f.respond(async (call) =>
      call.operation === "budget-invitation-response.mutate"
        ? held.promise
        : inbox(),
    );
    const result = expect(
      f.owner.respond({ ...command, ...patch }),
    ).rejects.toMatchObject({ code: "version_conflict" });
    expect(f.owner.getSnapshot().rows).toHaveLength(1);
    held.reject(platformError("version_conflict"));
    await result;
  }
});
it("never dispatches after durable persistence fails", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.put.mockImplementation(() => {
    throw new Error("Synthetic storage refusal");
  });
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("retry_later"),
  );
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
});
it("retains a known commit when cleanup fails and retries only cleanup", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.remove.mockImplementationOnce(() => {
    throw new Error("Synthetic cleanup refusal");
  });
  await expect(f.owner.respond(command)).resolves.toEqual(receipt);
  expect(f.records.size).toBe(1);
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    recoveryError: true,
  });
  const count = f.transport.execute.mock.calls.length;
  f.owner.recover();
  expect(f.records.size).toBe(0);
  expect(f.transport.execute).toHaveBeenCalledTimes(count);
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
});
it("preserves known success when refreshing fails", async () => {
  const f = setup();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "budget-invitation-response.mutate") return receipt;
    throw new Error("Synthetic read refusal");
  });
  await expect(f.owner.respond(command)).resolves.toEqual(receipt);
  expect(f.records.size).toBe(0);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    pending: [],
    rows: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
});
it("retains corrupt recovery and prevents writes until explicit repair", async () => {
  const f = setup();
  await f.owner.refresh();
  f.records.set(command.requestId, { ...command, expectedVersion: 0 });
  f.owner.recover();
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("retry_later"),
  );
  expect(f.records.size).toBe(1);
  f.records.clear();
  f.owner.recover();
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
});
it("rejects a conflicting recovered request without replacing its existing intent", async () => {
  const f = setup([command]);
  f.records.set(command.requestId, { ...command, expectedRole: "owner" });
  f.owner.recover();
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  expect(f.owner.getSnapshot().pending[0]?.command).toEqual(command);
});
it.each(["dispose", "lifetime", "session"] as const)(
  "retires a dispatched response after %s without losing durable intent",
  async (kind) => {
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    f.respond(async () => held.promise);
    const result = expect(f.owner.respond(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() =>
      expect(f.transport.execute).toHaveBeenCalledTimes(2),
    );
    if (kind === "dispose") f.owner.dispose();
    else if (kind === "lifetime") f.lifetime.abort();
    else {
      f.scope.clear();
      f.lifetime.abort();
    }
    await result;
    held.resolve(receipt);
    expect(f.records.get(command.requestId)).toEqual(command);
    expect(f.owner.getSnapshot()).toMatchObject({
      closed: true,
      inbox: null,
      rows: [],
      pending: [],
    });
  },
);
it("keeps unknown dispatched results for explicit retry", async () => {
  const f = setup();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "budget-invitation-response.mutate")
      throw new Error("Synthetic reply lost");
    return inbox();
  });
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("transport_outcome_unknown", command.requestId),
  );
  expect(f.owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  expect(f.records.size).toBe(1);
});
it("captures namespace, journal, data and parent lifetime ports", async () => {
  const f = setup(),
    replacement = new AbortController(),
    oldRemove = f.journal.remove;
  f.context.userId = id(9);
  f.context.instanceId = id(9);
  f.options.lifetime = replacement.signal;
  f.options.data.respondBudgetInvitation = vi.fn();
  f.options.data.readPendingBudgetInvitations = vi.fn();
  f.options.journal = { read: vi.fn(), put: vi.fn(), remove: vi.fn() };
  await f.owner.refresh();
  await expect(f.owner.respond(command)).resolves.toEqual(receipt);
  expect(oldRemove).toHaveBeenCalledWith(command.requestId);
  expect(f.options.journal.put).not.toHaveBeenCalled();
  expect(f.options.data.respondBudgetInvitation).not.toHaveBeenCalled();
  replacement.abort();
  expect(f.owner.getSnapshot().closed).toBe(false);
  f.lifetime.abort();
  expect(f.owner.getSnapshot().closed).toBe(true);
});
it("refuses local ownership and starts an already retired lifetime closed", () => {
  const f = setup();
  expect(() =>
    createBudgetInvitationResponseSession({
      ...f.options,
      context: { ...f.options.context, mode: "local" },
    }),
  ).toThrow();
  const retired = new AbortController();
  retired.abort();
  const read = vi.fn(() => [command]);
  const owner = createBudgetInvitationResponseSession({
    ...f.options,
    lifetime: retired.signal,
    journal: { ...f.journal, read },
  });
  expect(owner.getSnapshot().closed).toBe(true);
  expect(read).not.toHaveBeenCalled();
  owner.dispose();
});
it("bounds recovery selectors and closed operations", async () => {
  const f = setup();
  await expect(f.owner.retry("invalid")).rejects.toEqual(
    platformError("invalid_input"),
  );
  await expect(f.owner.retry(id(777))).rejects.toEqual(
    platformError("invalid_input"),
  );
  await expect(f.owner.refresh(-1)).rejects.toEqual(
    platformError("invalid_input"),
  );
  f.owner.dispose();
  await expect(f.owner.refresh()).rejects.toEqual(platformError("cancelled"));
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("cancelled"),
  );
  await expect(f.owner.retry(command.requestId)).rejects.toEqual(
    platformError("cancelled"),
  );
  expect(() => f.owner.recover()).toThrow();
  expect(() => f.owner.dismissConflict(command.requestId)).toThrow();
  const listener = vi.fn();
  f.owner.subscribe(listener)();
  f.owner.invalidate(platformError("denied"));
  expect(listener).not.toHaveBeenCalled();
});
it("drains a read started before historical retry and ignores its late result", async () => {
  const f = setup([command]),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toEqual(
    platformError("cancelled"),
  );
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
  await old;
  expect(f.owner.getSnapshot()).toMatchObject({
    inbox: { scopeRevision: 1, invitations: [] },
    refreshRequired: false,
  });
  held.resolve({ ...inbox(), scopeRevision: 100 });
  await Promise.resolve();
  expect(f.owner.getSnapshot().inbox?.scopeRevision).toBe(1);
});
it("keeps a reentrant personal revision floor and refuses stale acknowledgement", async () => {
  const f = setup();
  let raised = false,
    reentrant: Promise<void> | undefined;
  const stop = f.owner.subscribe(() => {
    if (!raised && f.owner.getSnapshot().status === "ready") {
      raised = true;
      reentrant = f.owner.refresh(9);
      expect(f.owner.getSnapshot().inbox).toBeNull();
    }
  });
  const pending = f.owner.refresh();
  await expect(pending).rejects.toEqual(platformError("retry_later"));
  expect(reentrant).toBe(pending);
  stop();
  f.setCurrent({ ...inbox(), scopeRevision: 9 });
  await f.owner.refresh();
  expect(f.owner.getSnapshot().inbox?.scopeRevision).toBe(9);
});
it("installs read ownership before a loading observer reenters", async () => {
  const f = setup();
  await f.owner.refresh();
  f.setCurrent({ ...inbox(), scopeRevision: 9 });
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
it("installs write ownership before a saving observer reenters", async () => {
  const f = setup();
  await f.owner.refresh();
  let observed: Promise<unknown> | undefined;
  const stop = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending[0]?.status === "saving")
      observed = f.owner.respond(command);
  });
  const pending = f.owner.respond(command);
  expect(observed).toBe(pending);
  await pending;
  stop();
  expect(f.transport.execute).toHaveBeenCalledTimes(3);
});
it("preserves a new personal revision floor while a response is saving", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? held.promise
      : { ...inbox(), scopeRevision: 1, invitations: [] },
  );
  const pending = f.owner.respond(command);
  await expect(f.owner.refresh(10)).rejects.toEqual(
    platformError("retry_later"),
  );
  expect(f.owner.getSnapshot().inbox).toBeNull();
  held.resolve(receipt);
  await pending;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    inbox: null,
    refreshError: { code: "retry_later" },
  });
});
it("invalidates earlier reads and sanitizes untrusted diagnostics", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toEqual(
    platformError("cancelled"),
  );
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  f.owner.invalidate(platformError("denied"));
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "denied",
    inbox: null,
  });
  await f.owner.refresh();
  await old;
  held.resolve(inbox());
  expect(f.owner.getSnapshot().status).toBe("ready");
  f.owner.invalidate(new Error("Synthetic private diagnostic"));
  expect(f.owner.getSnapshot().refreshError).toEqual(
    platformError("retry_later"),
  );
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "Synthetic private diagnostic",
  );
});
it("keeps multiple independent targets pending and reconciles after all settle", async () => {
  const f = setup(),
    first = deferredAuth<unknown>(),
    second = deferredAuth<unknown>(),
    initial = inbox();
  initial.invitations.push({
    ...initial.invitations[0]!,
    id: id(31),
    budgetId: id(21),
    role: "edit",
  });
  f.setCurrent(initial);
  await f.owner.refresh();
  const other = budgetInvitationResponseCommandSchema.parse({
    ...command,
    requestId: id(1010),
    invitationId: id(31),
    budgetId: id(21),
    expectedRole: "edit",
  });
  const otherReceipt = budgetInvitationResponseReceiptSchema.parse({
    ...receipt,
    requestId: other.requestId,
    invitationId: other.invitationId,
    budgetId: other.budgetId,
    role: "edit",
    scopeRevision: 2,
  });
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? budgetInvitationResponseCommandSchema.parse(call.request).requestId ===
        command.requestId
        ? first.promise
        : second.promise
      : { ...inbox(), scopeRevision: 2, invitations: [] },
  );
  const a = f.owner.respond(command),
    b = f.owner.respond(other);
  expect(f.owner.getSnapshot().rows).toEqual([]);
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(3));
  first.resolve(receipt);
  await expect(a).resolves.toEqual(receipt);
  expect(f.owner.getSnapshot().pending).toHaveLength(1);
  second.resolve(otherReceipt);
  await expect(b).resolves.toEqual(otherReceipt);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    pending: [],
    inbox: { scopeRevision: 2, invitations: [] },
    refreshRequired: false,
  });
});
it("keeps malformed receipts uncertain without private diagnostics", async () => {
  const f = setup();
  await f.owner.refresh();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? { ...receipt, privateDetail: "synthetic-private-detail" }
      : inbox(),
  );
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("transport_outcome_unknown", command.requestId),
  );
  expect(f.owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "synthetic-private-detail",
  );
});
it("independently checks an injected adapter's acknowledgement", async () => {
  const f = setup(),
    owner = createBudgetInvitationResponseSession({
      ...f.options,
      data: {
        ...f.options.data,
        respondBudgetInvitation: async () => ({ ...receipt, actorId: id(3) }),
      },
    });
  cleanups.push(owner.dispose);
  await owner.refresh();
  await expect(owner.respond(command)).rejects.toEqual(
    platformError("transport_outcome_unknown", command.requestId),
  );
  expect(owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
});
it("retains a timed-out response and cleans up its timer", async () => {
  const f = setup();
  await f.owner.refresh();
  vi.useFakeTimers();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? new Promise(() => {})
      : inbox(),
  );
  const outcome = expect(f.owner.respond(command)).rejects.toEqual(
    platformError("transport_outcome_unknown", command.requestId),
  );
  await vi.advanceTimersByTimeAsync(1001);
  await outcome;
  expect(f.owner.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  expect(f.records.size).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
});
it("retires a confirmed initial refusal and keeps current offers", async () => {
  const f = setup();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "budget-invitation-response.mutate")
      throw platformError("denied");
    return inbox();
  });
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("denied", command.requestId),
  );
  expect(f.records.size).toBe(0);
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    rows: [{ id: command.invitationId }],
  });
});
it("recovers an actual browser journal after its owner is replaced", async () => {
  const f = setup(),
    storage = memoryStorage();
  const journal = createBrowserBudgetInvitationResponseJournal(
    storage,
    "a".repeat(20),
    f.context,
  );
  journal.put(command);
  const original = createBudgetInvitationResponseSession({
    ...f.options,
    journal,
  });
  original.dispose();
  const replacement = createBudgetInvitationResponseSession({
    ...f.options,
    journal: createBrowserBudgetInvitationResponseJournal(
      storage,
      "a".repeat(20),
      { ...f.context, generation: f.context.generation + 1 },
    ),
  });
  cleanups.push(replacement.dispose);
  expect(replacement.getSnapshot().pending).toEqual([
    { command, status: "uncertain" },
  ]);
  await replacement.retry(command.requestId);
  expect(storage.length).toBe(0);
});
it("passes reads through the existing bounded scheduler and cancels queued work", async () => {
  const f = setup(),
    batches = createReadBatches(),
    held = deferredAuth<void>(),
    gate = new AbortController();
  const busy = batches.run(() => held.promise, gate.signal);
  const owner = createBudgetInvitationResponseSession({
    ...f.options,
    readBatches: batches,
  });
  cleanups.push(owner.dispose);
  const queued = expect(owner.refresh()).rejects.toEqual(
    platformError("cancelled"),
  );
  await Promise.resolve();
  owner.dispose();
  await queued;
  held.resolve();
  await busy;
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("freezes published commands and detaches mutable input", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.respond(async (call) =>
    call.operation === "budget-invitation-response.mutate"
      ? held.promise
      : { ...inbox(), scopeRevision: 1, invitations: [] },
  );
  const input = { ...command },
    pending = f.owner.respond(input);
  input.invitationId = id(99);
  expect(Object.isFrozen(f.owner.getSnapshot())).toBe(true);
  expect(Object.isFrozen(f.owner.getSnapshot().pending)).toBe(true);
  expect(Object.isFrozen(f.owner.getSnapshot().pending[0]?.command)).toBe(true);
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(2));
  expect(f.transport.execute.mock.calls[1]![0].request).toEqual(command);
  held.resolve(receipt);
  await pending;
});
it("does not dispatch after a saving observer retires its lifetime", async () => {
  const f = setup();
  await f.owner.refresh();
  const stop = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending[0]?.status === "saving")
      f.lifetime.abort();
  });
  await expect(f.owner.respond(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  stop();
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  expect(f.records.size).toBe(1);
});
it("recovery publication cannot revive an owner retired by its subscriber", async () => {
  const f = setup();
  await f.owner.refresh();
  f.records.set(command.requestId, command);
  const stop = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending.length) f.lifetime.abort();
  });
  await expect(f.owner.respond(command)).rejects.toEqual(
    platformError("cancelled"),
  );
  stop();
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
