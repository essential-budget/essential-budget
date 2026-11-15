import {
  invitationBlocksResultSchema,
  pendingBudgetInvitationsResultSchema,
} from "@essential-budget/core";
import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createPersonalSharingSession } from "../src/personal-sharing-session.js";
import { createBrowserBudgetInvitationResponseJournal } from "../src/budget-invitation-response-journal.js";
import { createBrowserInvitationBlockJournal } from "../src/invitation-block-journal.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { personalSharingFixture } from "./personal-sharing-session-fixture.js";
import { responseCommand } from "./budget-invitation-response-fixture.js";
import { blockAdd, blockRemove } from "./invitation-blocks-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";

const fixtures: ReturnType<typeof personalSharingFixture>[] = [];
function setup() {
  const f = personalSharingFixture();
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
});

it("constructs without prerequisite reads and observes only requested features", async () => {
  const f = setup();
  expect(f.transport.execute).not.toHaveBeenCalled();
  await f.owner.refreshObserved(0);
  expect(f.transport.execute).not.toHaveBeenCalled();
  await f.owner.invitations.refresh();
  f.transport.execute.mockClear();
  f.setRevision(2);
  await f.owner.refreshObserved(2);
  expect(
    f.transport.execute.mock.calls.map(([call]) => call.operation),
  ).toEqual(["pending-budget-invitations.read"]);
  expect(f.owner.invitations.getSnapshot().inbox?.scopeRevision).toBe(2);
  expect(f.owner.blocks.getSnapshot().status).toBe("idle");
});

it("starts both observed reads together inside one scheduled batch", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  const held = deferredAuth<void>(),
    started: string[] = [];
  f.setRevision(3);
  f.transport.execute.mockImplementation(async (call) => {
    started.push(call.operation);
    await held.promise;
    return f.execute(call);
  });
  const refresh = f.owner.refreshObserved(3);
  await vi.waitFor(() => expect(started).toHaveLength(2));
  expect(started).toEqual([
    "pending-budget-invitations.read",
    "invitation-blocks.read",
  ]);
  const next = vi.fn(async () => {}),
    queued = f.scheduler.run(next, f.lifetime.signal);
  expect(next).not.toHaveBeenCalled();
  held.resolve();
  await refresh;
  await queued;
  expect(next).toHaveBeenCalledTimes(1);
  expect(f.owner.invitations.getSnapshot().inbox?.scopeRevision).toBe(3);
  expect(f.owner.blocks.getSnapshot().listing?.scopeRevision).toBe(3);
});

it("drains the other independent read before releasing a failed batch", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  const held = deferredAuth<void>();
  f.transport.execute.mockImplementation(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      throw platformError("retry_later");
    await held.promise;
    return f.execute(call);
  });
  const refresh = f.owner.refreshObserved().catch((error) => error);
  await vi.waitFor(() =>
    expect(f.owner.invitations.getSnapshot().status).toBe("error"),
  );
  const next = vi.fn(async () => {}),
    queued = f.scheduler.run(next, f.lifetime.signal);
  expect(next).not.toHaveBeenCalled();
  held.resolve();
  expect(await refresh).toMatchObject({ code: "retry_later" });
  await queued;
  expect(f.invalidated).not.toHaveBeenCalled();
  expect(f.owner.blocks.getSnapshot().status).toBe("ready");
});

it("reconciles access and observed block policy once for duplicate response calls", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  const a = f.owner.invitations.respond(responseCommand),
    b = f.owner.invitations.respond(responseCommand);
  expect(a).toBe(b);
  await expect(a).resolves.toMatchObject({
    action: "accept",
    scopeRevision: 1,
  });
  expect(f.refreshAccess).toHaveBeenCalledTimes(1);
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  expect(f.owner.blocks.getSnapshot().listing?.scopeRevision).toBe(1);
  expect(f.storage.length).toBe(0);
});

it("shares bulk reconciliation and keeps empty batches free of access reads", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await expect(f.owner.invitations.respondMany([])).resolves.toMatchObject({
    items: [],
  });
  expect(f.refreshAccess).not.toHaveBeenCalled();
  const a = f.owner.invitations.respondMany([responseCommand]);
  expect(f.owner.invitations.respondMany([{ ...responseCommand }])).toBe(a);
  expect((await a).succeeded).toBe(1);
  expect(f.refreshAccess).toHaveBeenCalledTimes(1);
});

it("reconciles current access after an unknown response without resending it", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  let lost = false;
  f.transport.execute.mockImplementation(async (call) => {
    const result = await f.execute(call);
    if (call.operation === "budget-invitation-response.mutate" && !lost) {
      lost = true;
      throw platformError("transport_outcome_unknown");
    }
    return result;
  });
  await expect(
    f.owner.invitations.respond(responseCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  expect(f.refreshAccess).toHaveBeenCalledTimes(1);
  expect(f.owner.invitations.getSnapshot().pending).toMatchObject([
    { command: responseCommand, status: "uncertain" },
  ]);
  expect(f.receipts.size).toBe(1);
  await expect(
    f.owner.invitations.retry(responseCommand.requestId),
  ).resolves.toMatchObject({ requestId: responseCommand.requestId });
  expect(f.receipts.size).toBe(1);
  expect(f.storage.length).toBe(0);
});

it("refreshes an observed inbox after unblock without rereading budget access", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  await expect(f.owner.blocks.mutate(blockRemove)).resolves.toMatchObject({
    removedAt: expect.any(String),
  });
  expect(f.owner.blocks.getSnapshot().rows).toEqual([]);
  expect(f.owner.invitations.getSnapshot().inbox?.scopeRevision).toBe(1);
  expect(f.refreshAccess).not.toHaveBeenCalled();
});

it("does not load an unobserved inbox after changing block policy", async () => {
  const f = setup();
  await f.owner.blocks.refresh();
  f.transport.execute.mockClear();
  await f.owner.blocks.mutate(blockAdd);
  expect(
    f.transport.execute.mock.calls.map(([call]) => call.operation),
  ).toEqual(["invitation-block.mutate", "invitation-blocks.read"]);
  expect(f.owner.invitations.getSnapshot().status).toBe("idle");
});

it("keeps confirmed success through a transient access reconciliation error", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  f.refreshAccess.mockRejectedValue(platformError("retry_later"));
  await expect(
    f.owner.invitations.respond(responseCommand),
  ).resolves.toMatchObject({ action: "accept" });
  expect(f.storage.length).toBe(0);
  expect(f.invalidated).not.toHaveBeenCalled();
  expect(f.owner.invitations.getSnapshot().closed).toBe(false);
});

it("keeps a known receipt when access reconciliation retires the entire session", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  f.refreshAccess.mockRejectedValue(platformError("membership_required"));
  await expect(
    f.owner.invitations.respond(responseCommand),
  ).resolves.toMatchObject({ action: "accept" });
  expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(
    platformError("membership_required"),
  );
  expect(f.owner.invitations.getSnapshot()).toMatchObject({
    closed: true,
    inbox: null,
  });
  expect(f.owner.blocks.getSnapshot()).toMatchObject({
    closed: true,
    listing: null,
  });
  expect(f.storage.length).toBe(0);
});

it.each(["unauthenticated", "membership_required", "denied"] as const)(
  "retires both capabilities exactly once after personal %s",
  async (code) => {
    const f = setup();
    await f.owner.invitations.refresh();
    await f.owner.blocks.refresh();
    f.transport.execute.mockRejectedValue(platformError(code));
    await expect(f.owner.refreshObserved()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(platformError(code));
    expect(f.owner.invitations.getSnapshot().closed).toBe(true);
    expect(f.owner.blocks.getSnapshot().closed).toBe(true);
  },
);

it("retains durable response and block recovery through parent retirement", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  const held = deferredAuth<unknown>();
  f.transport.execute.mockImplementation(async (call) => {
    call.dispatched();
    return held.promise;
  });
  const response = f.owner.invitations
    .respond(responseCommand)
    .catch((error) => error);
  const block = f.owner.blocks.mutate(blockRemove).catch((error) => error);
  await vi.waitFor(() => expect(f.storage.length).toBe(2));
  await vi.waitFor(() =>
    expect(
      f.transport.execute.mock.calls.filter(([call]) =>
        call.operation.endsWith(".mutate"),
      ),
    ).toHaveLength(2),
  );
  f.lifetime.abort();
  expect(await response).toMatchObject({ code: "transport_outcome_unknown" });
  expect(await block).toMatchObject({ code: "transport_outcome_unknown" });
  expect(
    createBrowserBudgetInvitationResponseJournal(
      f.storage,
      f.options.projectReference,
      f.context,
    ).read(),
  ).toEqual([responseCommand]);
  expect(
    createBrowserInvitationBlockJournal(
      f.storage,
      f.options.projectReference,
      f.context,
    ).read(),
  ).toEqual([blockRemove]);
  expect(f.invalidated).not.toHaveBeenCalled();
  held.resolve(null);
});

it("captures effect options, context and parent lifetime at composition", async () => {
  const f = setup(),
    other = memoryStorage(),
    replacement = new AbortController();
  f.options.context.userId = id(9);
  f.options.projectReference = "b".repeat(20);
  f.options.storage = other;
  f.options.lifetime = replacement.signal;
  f.options.data.readPendingBudgetInvitations = vi.fn(async () => {
    throw new Error("Redirected read");
  });
  f.options.data.respondBudgetInvitation = vi.fn(async () => {
    throw new Error("Redirected response");
  });
  f.options.data.mutateInvitationBlock = vi.fn(async () => {
    throw new Error("Redirected block");
  });
  f.options.refreshAccess = vi.fn(async () => {
    throw new Error("Redirected access");
  });
  replacement.abort();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  await f.owner.invitations.respond(responseCommand);
  await f.owner.blocks.mutate(blockRemove);
  expect(f.refreshAccess).toHaveBeenCalledTimes(1);
  expect(other.length).toBe(0);
  f.lifetime.abort();
  expect(f.owner.blocks.getSnapshot().closed).toBe(true);
});

it("uses immutable public capabilities and refuses invalid floors and closed reads", async () => {
  const f = setup();
  expect(Object.isFrozen(f.owner)).toBe(true);
  expect(Object.isFrozen(f.owner.invitations)).toBe(true);
  expect(Object.isFrozen(f.owner.blocks)).toBe(true);
  await expect(f.owner.refreshObserved(-1)).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(f.owner.blocks.refresh(Number.NaN)).rejects.toMatchObject({
    code: "invalid_input",
  });
  f.owner.dispose();
  await expect(f.owner.invitations.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect(f.owner.refreshObserved()).rejects.toMatchObject({
    code: "cancelled",
  });
});

it("rejects local construction and closes an already retired parent without reads", () => {
  const f = setup();
  expect(() =>
    createPersonalSharingSession({
      ...f.options,
      context: { ...f.context, mode: "local" },
    }),
  ).toThrow();
  const lifetime = new AbortController();
  lifetime.abort();
  const retired = createPersonalSharingSession({
    ...f.options,
    lifetime: lifetime.signal,
  });
  expect(retired.invitations.getSnapshot().closed).toBe(true);
  expect(retired.blocks.getSnapshot().closed).toBe(true);
  expect(f.transport.execute).not.toHaveBeenCalled();
  retired.dispose();
});

it.each(["confirmed", "uncertain", "batch-with-failed-inbox"] as const)(
  "carries the latest personal revision into block reads after a %s response",
  async (kind) => {
    const f = setup();
    await f.owner.invitations.refresh();
    await f.owner.blocks.refresh();
    f.transport.execute.mockImplementation(async (call) => {
      if (call.operation === "invitation-blocks.read") {
        const result = await f.execute(call);
        return {
          ...invitationBlocksResultSchema.parse(result),
          scopeRevision: 0,
        };
      }
      if (
        call.operation === "pending-budget-invitations.read" &&
        kind === "batch-with-failed-inbox" &&
        f.getRevision() > 0
      )
        throw platformError("retry_later");
      const result = await f.execute(call);
      if (
        call.operation === "budget-invitation-response.mutate" &&
        kind === "uncertain"
      )
        throw platformError("transport_outcome_unknown");
      return result;
    });
    if (kind === "batch-with-failed-inbox")
      expect(
        (await f.owner.invitations.respondMany([responseCommand])).succeeded,
      ).toBe(1);
    else if (kind === "uncertain")
      await expect(
        f.owner.invitations.respond(responseCommand),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    else
      await expect(
        f.owner.invitations.respond(responseCommand),
      ).resolves.toMatchObject({ scopeRevision: 1 });
    expect(f.owner.blocks.getSnapshot()).toMatchObject({
      status: "error",
      listing: null,
      refreshError: { code: "retry_later" },
    });
    expect(f.invalidated).not.toHaveBeenCalled();
    expect(f.refreshAccess).toHaveBeenCalledTimes(1);
    f.transport.execute.mockImplementation(f.execute);
    await f.owner.blocks.refresh();
    expect(f.owner.blocks.getSnapshot().listing?.scopeRevision).toBe(1);
  },
);

it("carries a block receipt's personal revision into the related inbox read", async () => {
  const f = setup();
  await f.owner.invitations.refresh();
  await f.owner.blocks.refresh();
  f.transport.execute.mockImplementation(async (call) => {
    const result = await f.execute(call);
    return call.operation === "pending-budget-invitations.read"
      ? {
          ...pendingBudgetInvitationsResultSchema.parse(result),
          scopeRevision: 0,
        }
      : result;
  });
  await expect(f.owner.blocks.mutate(blockRemove)).resolves.toMatchObject({
    scopeRevision: 1,
  });
  expect(f.owner.invitations.getSnapshot()).toMatchObject({
    status: "error",
    inbox: null,
    refreshError: { code: "retry_later" },
  });
  expect(f.owner.blocks.getSnapshot().listing?.scopeRevision).toBe(1);
  expect(f.refreshAccess).not.toHaveBeenCalled();
  expect(f.invalidated).not.toHaveBeenCalled();
});
