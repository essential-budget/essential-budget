import { afterEach, expect, it, vi } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  type BudgetInvitationResponseReceipt,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { responseBatchFixture } from "./budget-invitation-response-batch-fixture.js";

const fixtures: ReturnType<typeof responseBatchFixture>[] = [];
function setup(action: "accept" | "decline" = "accept", count = 5) {
  const f = responseBatchFixture(action, count);
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.dispose();
});

it.each(["accept", "decline"] as const)(
  "commits every %s independently over multiple bounded groups",
  async (action) => {
    const f = setup(action);
    await f.owner.refresh();
    const result = await f.owner.respondMany(f.commands);
    expect(result).toMatchObject({ succeeded: 5, failed: 0, uncertain: 0 });
    expect(result.items.map((item) => item.command)).toEqual(f.commands);
    expect(
      result.items.every(
        (item) =>
          item.status === "committed" &&
          item.receipt.action === action &&
          !item.receipt.blockInviter,
      ),
    ).toBe(true);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      rows: [],
      pending: [],
      refreshRequired: false,
    });
    expect(f.records.size).toBe(0);
    expect(f.journal.put).toHaveBeenCalledTimes(5);
  },
);

it("never admits more than two and drains each group before the next", async () => {
  const f = setup(),
    held = f.commands.map(() => deferredAuth<void>()),
    dispatched: string[] = [];
  await f.owner.refresh();
  let running = 0,
    maximum = 0;
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    const command = budgetInvitationResponseCommandSchema.parse(call.request),
      index = f.commands.findIndex(
        (item) => item.requestId === command.requestId,
      );
    dispatched.push(command.requestId);
    running += 1;
    maximum = Math.max(maximum, running);
    try {
      await held[index]!.promise;
      return f.commit(command);
    } finally {
      running -= 1;
    }
  });
  const operation = f.owner.respondMany(f.commands);
  await vi.waitFor(() =>
    expect(dispatched).toEqual(
      f.commands.slice(0, 2).map((item) => item.requestId),
    ),
  );
  held[0]!.resolve();
  await vi.waitFor(() => expect(f.journal.remove).toHaveBeenCalledTimes(1));
  expect(dispatched).toHaveLength(2);
  held[1]!.resolve();
  await vi.waitFor(() => expect(dispatched).toHaveLength(4));
  held[2]!.resolve();
  held[3]!.resolve();
  await vi.waitFor(() => expect(dispatched).toHaveLength(5));
  held[4]!.resolve();
  expect((await operation).succeeded).toBe(5);
  expect(maximum).toBe(2);
});

it("preserves mixed outcomes and explicitly recovers only the original unknown request", async () => {
  const f = setup(),
    receipts = new Map<string, BudgetInvitationResponseReceipt>(),
    dispatched: string[] = [];
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    const command = budgetInvitationResponseCommandSchema.parse(call.request);
    dispatched.push(command.requestId);
    const saved = receipts.get(command.requestId);
    if (saved) return saved;
    if (command.requestId === f.commands[1]!.requestId)
      throw platformError("version_conflict");
    if (command.requestId === f.commands[4]!.requestId)
      throw platformError("denied");
    const receipt = f.commit(command);
    receipts.set(command.requestId, receipt);
    if (command.requestId === f.commands[2]!.requestId)
      throw platformError("transport_outcome_unknown");
    return receipt;
  });
  const result = await f.owner.respondMany(f.commands);
  expect(result).toMatchObject({ succeeded: 2, failed: 2, uncertain: 1 });
  expect(result.items.map((item) => item.status)).toEqual([
    "committed",
    "failed",
    "uncertain",
    "committed",
    "failed",
  ]);
  expect(f.owner.getSnapshot().rows.map((row) => row.id)).toEqual([
    f.commands[1]!.invitationId,
    f.commands[4]!.invitationId,
  ]);
  expect([...f.records.values()]).toEqual([f.commands[2]]);
  const before = dispatched.length;
  expect((await f.owner.respondMany([f.commands[2]])).uncertain).toBe(1);
  expect(dispatched).toHaveLength(before);
  await expect(f.owner.retry(f.commands[2]!.requestId)).resolves.toEqual(
    receipts.get(f.commands[2]!.requestId),
  );
  expect(dispatched).toEqual([
    ...f.commands.map((item) => item.requestId),
    f.commands[2]!.requestId,
  ]);
  expect(f.records.size).toBe(0);
  expect(result.items[2]!.status).toBe("uncertain");
});

it.each([
  "duplicate-request",
  "duplicate-target",
  "mixed-action",
  "blocked",
  "malformed",
])("refuses %s batch before persistence or dispatch", async (kind) => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockClear();
  const first = f.commands[0]!,
    second = f.commands[1]!;
  const input =
    kind === "duplicate-request"
      ? [first, { ...second, requestId: first.requestId }]
      : kind === "duplicate-target"
        ? [first, { ...second, invitationId: first.invitationId }]
        : kind === "mixed-action"
          ? [first, { ...second, action: "decline" }]
          : kind === "blocked"
            ? [{ ...first, action: "decline", blockInviter: true }]
            : [first, { ...second, expectedVersion: 0 }];
  await expect(f.owner.respondMany(input)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(f.journal.put).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
});

it("captures consent and shares only the identical active batch", async () => {
  const f = setup(),
    held = deferredAuth<void>();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    await held.promise;
    return f.commit(budgetInvitationResponseCommandSchema.parse(call.request));
  });
  const source = f.commands.map((item) => ({ ...item })),
    original = structuredClone(source);
  const operation = f.owner.respondMany(source);
  expect(f.owner.respondMany(original)).toBe(operation);
  source[0]!.expectedRole = "owner";
  source.pop();
  await expect(f.owner.respondMany(source)).rejects.toMatchObject({
    code: "retry_later",
  });
  held.resolve();
  expect((await operation).items.map((item) => item.command)).toEqual(original);
  await expect(f.owner.respondMany([])).resolves.toMatchObject({
    items: [],
    succeeded: 0,
  });
});

it("installs batch ownership before a saving observer reenters", async () => {
  const f = setup();
  await f.owner.refresh();
  let reentered: ReturnType<typeof f.owner.respondMany> | undefined;
  const unsubscribe = f.owner.subscribe(() => {
    if (!reentered && f.owner.getSnapshot().pending.length)
      reentered = f.owner.respondMany(f.commands);
  });
  const operation = f.owner.respondMany(f.commands);
  await operation;
  unsubscribe();
  expect(reentered).toBe(operation);
  expect(f.journal.put).toHaveBeenCalledTimes(5);
});

it("keeps committed first-group results when fresh reads fail", async () => {
  const f = setup();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      throw platformError("unauthenticated");
    return f.commit(budgetInvitationResponseCommandSchema.parse(call.request));
  });
  const result = await f.owner.respondMany(f.commands);
  expect(result).toMatchObject({ succeeded: 2, failed: 3, uncertain: 0 });
  expect(f.journal.put).toHaveBeenCalledTimes(2);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "denied",
    inbox: null,
    pending: [],
  });
});

it("keeps known commits through cleanup failure without resending them", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.remove.mockImplementation(() => {
    throw new Error("Synthetic storage refusal");
  });
  const result = await f.owner.respondMany(f.commands);
  expect(result).toMatchObject({ succeeded: 2, failed: 3, uncertain: 0 });
  expect(f.journal.put).toHaveBeenCalledTimes(2);
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  const calls = f.transport.execute.mock.calls.length;
  f.journal.remove.mockImplementation((requestId) => {
    f.records.delete(requestId);
  });
  f.owner.recover();
  expect(f.records.size).toBe(0);
  expect(f.transport.execute).toHaveBeenCalledTimes(calls);
});

it("stops all queued intent when its lifetime retires before dispatch", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockClear();
  const operation = f.owner.respondMany(f.commands);
  f.lifetime.abort();
  const result = await operation;
  expect(result).toMatchObject({ succeeded: 0, failed: 5, uncertain: 0 });
  expect(
    result.items.every(
      (item) => item.status === "failed" && item.error.code === "cancelled",
    ),
  ).toBe(true);
  expect(f.journal.put).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
  await expect(f.owner.respondMany([])).rejects.toMatchObject({
    code: "cancelled",
  });
});

it("retains dispatched uncertainty and cancels only the queued remainder", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  let dispatched = 0;
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    dispatched += 1;
    return held.promise;
  });
  const operation = f.owner.respondMany(f.commands);
  await vi.waitFor(() => expect(dispatched).toBe(2));
  f.owner.dispose();
  const result = await operation;
  expect(result).toMatchObject({ succeeded: 0, failed: 3, uncertain: 2 });
  expect(result.items.map((item) => item.status)).toEqual([
    "uncertain",
    "uncertain",
    "failed",
    "failed",
    "failed",
  ]);
  expect([...f.records.values()]).toEqual(f.commands.slice(0, 2));
  held.resolve(null);
  expect(f.owner.getSnapshot()).toMatchObject({
    closed: true,
    inbox: null,
    pending: [],
  });
});

it("preserves a known success when the remaining active response loses its lifetime", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    const command = budgetInvitationResponseCommandSchema.parse(call.request);
    return command.requestId === f.commands[0]!.requestId
      ? f.commit(command)
      : held.promise;
  });
  const operation = f.owner.respondMany(f.commands);
  await vi.waitFor(() => expect(f.journal.remove).toHaveBeenCalledTimes(1));
  f.lifetime.abort();
  const result = await operation;
  expect(result).toMatchObject({ succeeded: 1, failed: 3, uncertain: 1 });
  expect([...f.records.values()]).toEqual([f.commands[1]]);
  held.resolve(null);
});

it("does not dispatch after a saving observer disposes the owner", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockClear();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending.length) f.owner.dispose();
  });
  const result = await f.owner.respondMany(f.commands);
  expect(result).toMatchObject({ succeeded: 0, failed: 5, uncertain: 0 });
  expect(f.transport.execute).not.toHaveBeenCalled();
  expect([...f.records.values()]).toEqual([f.commands[0]]);
});

it("preserves exact queued roles and replacement identity across groups", async () => {
  const f = setup();
  await f.owner.refresh();
  const dispatched: string[] = [];
  f.respond(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return f.getCurrent();
    const command = budgetInvitationResponseCommandSchema.parse(call.request);
    dispatched.push(command.invitationId);
    if (command.requestId === f.commands[2]!.requestId) {
      expect(command).toEqual(f.commands[2]);
      throw platformError("version_conflict");
    }
    const receipt = f.commit(command);
    if (receipt.scopeRevision === 2) {
      const current = f.getCurrent();
      f.setCurrent({
        ...current,
        scopeRevision: 3,
        invitations: current.invitations.map((row) =>
          row.id === f.commands[2]!.invitationId
            ? { ...row, version: 2, role: "owner" }
            : row.id === f.commands[3]!.invitationId
              ? { ...row, id: id(1999), role: "edit" }
              : row,
        ),
      });
    }
    return receipt;
  });
  const result = await f.owner.respondMany(f.commands);
  expect(result).toMatchObject({ succeeded: 3, failed: 2, uncertain: 0 });
  expect(dispatched).not.toContain(f.commands[3]!.invitationId);
  expect(f.owner.getSnapshot().rows).toMatchObject([
    { id: f.commands[2]!.invitationId, version: 2, role: "owner" },
    { id: id(1999), role: "edit" },
  ]);
});

it("returns empty without effects and refuses cold current offers per item", async () => {
  const f = setup();
  await expect(f.owner.respondMany([])).resolves.toEqual({
    items: [],
    succeeded: 0,
    failed: 0,
    uncertain: 0,
  });
  expect((await f.owner.respondMany(f.commands)).failed).toBe(5);
  expect(f.journal.put).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
});
