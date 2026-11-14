import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetSharingInvitationsSession } from "../src/budget-sharing-invitations-session.js";
import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  memberAdapter as invitationAdapter,
  memberId as invitationId,
} from "./budget-members-fixture.js";
import { sharingInvitationsFixture } from "./budget-sharing-invitations-fixture.js";
function invitationFixture(actorId?: string) {
  return { ...sharingInvitationsFixture(actorId), scopeRevision: 0 };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(
  readBatches?: ReadBatches,
  identities?: { connectionId: string; userId: string },
) {
  const f = invitationAdapter(
      async () => invitationFixture(identities?.userId),
      "hosted",
      identities,
    ),
    lifetime = new AbortController();
  const owner = createBudgetSharingInvitationsSession({
    request: { budgetId: invitationId(20) },
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    ...(readBatches ? { readBatches } : {}),
  });
  cleanups.push(() => {
    owner.dispose();
    f.scope.clear();
  });
  return { ...f, lifetime, owner };
}
it("deduplicates reads and publishes one immutable budget sharing list", async () => {
  const f = setup(),
    held = deferredAuth<unknown>(),
    listener = vi.fn();
  f.transport.execute.mockImplementation(async () => held.promise);
  const unsubscribe = f.owner.subscribe(listener);
  expect(f.owner.getSnapshot()).toEqual({
    status: "idle",
    sharing: null,
    error: null,
  });
  const pending = f.owner.refresh();
  expect(f.owner.refresh()).toBe(pending);
  expect(f.owner.getSnapshot()).toEqual({
    status: "loading",
    sharing: null,
    error: null,
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  held.resolve(invitationFixture());
  const result = await pending;
  expect(f.owner.getSnapshot()).toEqual({
    status: "ready",
    sharing: result,
    error: null,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.invitations)).toBe(true);
  expect(Object.isFrozen(result.invitations[0])).toBe(true);
  expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  f.owner.close();
  expect(listener).toHaveBeenCalledTimes(2);
});
it("raises the revision floor during a pending read and rejects stale publication", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementation(async () => held.promise);
  const pending = f.owner.refresh();
  expect(f.owner.refresh(3)).toBe(pending);
  const outcome = expect(pending).rejects.toMatchObject({
    code: "retry_later",
  });
  held.resolve({ ...invitationFixture(), scopeRevision: 2 });
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
  });
  f.owner.close();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 2,
  });
  await expect(f.owner.refresh(1)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 3,
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ scopeRevision: 3 });
});
it("rejects unsafe revision floors without dispatch or poisoning the current read", async () => {
  const f = setup();
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])
    await expect(f.owner.refresh(revision)).rejects.toMatchObject({
      code: "invalid_input",
    });
  expect(f.transport.execute).not.toHaveBeenCalled();
  expect(f.owner.getSnapshot().status).toBe("idle");
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it("keeps empty or malformed replies distinct from success and permits explicit retry", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    invitations: null,
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
  });
  f.transport.execute.mockRejectedValue(
    new Error("Synthetic private diagnostic"),
  );
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "Synthetic private diagnostic",
  );
  expect(f.transport.execute).toHaveBeenCalledTimes(3);
  f.transport.execute.mockResolvedValue(invitationFixture());
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "clears private rows on %s with no automatic retry",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.transport.execute.mockRejectedValue(platformError(code));
    await expect(f.owner.refresh()).rejects.toMatchObject({ code });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      sharing: null,
      error: { code },
    });
    expect(f.transport.execute).toHaveBeenCalledTimes(2);
    f.transport.execute.mockResolvedValue(invitationFixture());
    await f.owner.refresh();
    expect(f.owner.getSnapshot().status).toBe("ready");
  },
);
it.each(["close", "dispose", "lifetime", "invalidate"] as const)(
  "clears immediately and refuses late data after %s",
  async (kind) => {
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async () => held.promise);
    const outcome = expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.owner.getSnapshot().sharing).toBeNull();
    await vi.waitFor(() =>
      expect(f.transport.execute).toHaveBeenCalledTimes(2),
    );
    if (kind === "close") f.owner.close();
    else if (kind === "dispose") f.owner.dispose();
    else if (kind === "lifetime") f.lifetime.abort();
    else f.owner.invalidate(platformError("denied"));
    await outcome;
    const status =
      kind === "close" ? "idle" : kind === "invalidate" ? "denied" : "closed";
    expect(f.owner.getSnapshot()).toMatchObject({ status, sharing: null });
    held.resolve(invitationFixture());
    await Promise.resolve();
    expect(f.owner.getSnapshot()).toMatchObject({ status, sharing: null });
    expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
  },
);
it("retires an idle sharing on lifetime loss and removes its listeners", async () => {
  const f = setup(),
    listener = vi.fn();
  await f.owner.refresh();
  const unsubscribe = f.owner.subscribe(listener);
  f.lifetime.abort();
  expect(f.owner.getSnapshot()).toEqual({
    status: "closed",
    sharing: null,
    error: null,
  });
  expect(listener).toHaveBeenCalledTimes(1);
  f.owner.close();
  f.owner.invalidate(null);
  f.owner.dispose();
  unsubscribe();
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(listener).toHaveBeenCalledTimes(1);
});
it("reopens after cancellation without an old response replacing newer data", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  f.owner.close();
  const current = invitationFixture();
  current.invitations[0]!.inviterEmail = "current@example.invalid";
  f.transport.execute.mockResolvedValue(current);
  const next = f.owner.refresh();
  await old;
  await next;
  held.resolve(invitationFixture());
  await Promise.resolve();
  expect(f.owner.getSnapshot().sharing?.invitations[0]?.inviterEmail).toBe(
    "current@example.invalid",
  );
});
it("isolates restored IDs across group and account owners", async () => {
  const a = setup(),
    b = setup(undefined, {
      connectionId: invitationId(30),
      userId: invitationId(1),
    }),
    c = setup(undefined, {
      connectionId: invitationId(31),
      userId: invitationId(32),
    });
  await Promise.all([a.owner.refresh(), b.owner.refresh(), c.owner.refresh()]);
  expect(a.owner.getSnapshot().sharing).not.toBe(b.owner.getSnapshot().sharing);
  a.lifetime.abort();
  expect(a.owner.getSnapshot().sharing).toBeNull();
  expect(b.owner.getSnapshot().sharing).toEqual(invitationFixture());
  expect(c.owner.getSnapshot().sharing).toEqual(
    invitationFixture(invitationId(32)),
  );
});
it("honors already-aborted lifetimes without transport or listener effects", async () => {
  const f = setup(),
    lifetime = new AbortController();
  lifetime.abort();
  const owner = createBudgetSharingInvitationsSession({
    request: { budgetId: invitationId(20) },
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
  });
  const listener = vi.fn(),
    unsubscribe = owner.subscribe(listener);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  unsubscribe();
  expect(owner.getSnapshot().status).toBe("closed");
  expect(listener).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("validates and detaches caller scope before owning effects", async () => {
  const f = setup();
  for (const context of [
    { ...f.context, userId: "invalid" },
    { ...f.context, mode: "local" as const },
  ])
    expect(() =>
      createBudgetSharingInvitationsSession({
        request: { budgetId: invitationId(20) },
        context,
        lifetime: f.lifetime.signal,
        data: f.data,
      }),
    ).toThrow();
  const context = { ...f.context },
    owner = createBudgetSharingInvitationsSession({
      request: { budgetId: invitationId(20) },
      context,
      lifetime: f.lifetime.signal,
      data: f.data,
    });
  cleanups.push(owner.dispose);
  context.userId = invitationId(99);
  await owner.refresh();
  expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
    context: f.context,
    request: { budgetId: invitationId(20) },
  });
});
it("refuses a foreign actor even through an injected data port", async () => {
  const f = setup(),
    owner = createBudgetSharingInvitationsSession({
      request: { budgetId: invitationId(20) },
      context: f.context,
      lifetime: f.lifetime.signal,
      data: {
        readBudgetSharingInvitations: vi.fn(async () =>
          invitationFixture(invitationId(9)),
        ),
      },
    });
  cleanups.push(owner.dispose);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "retry_later" });
  expect(owner.getSnapshot()).toMatchObject({ status: "error", sharing: null });
});
it("normalizes explicit invalidation without retaining data or private diagnostics", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(new Error("Synthetic private detail"));
  expect(f.owner.getSnapshot()).toEqual({
    status: "error",
    sharing: null,
    error: platformError("retry_later"),
  });
});
it("rejects acknowledgement when a subscriber retires the lifetime during publication", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "ready") f.lifetime.abort();
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(f.owner.getSnapshot().status).toBe("closed");
});
it("does not dispatch when a loading subscriber closes the owner", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "loading") f.owner.close();
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(f.owner.getSnapshot().status).toBe("idle");
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("cancels queued invitation reads through existing shared admission", async () => {
  const batches = createReadBatches(),
    held = deferredAuth<void>(),
    active = new AbortController();
  const blocker = batches.run(() => held.promise, active.signal),
    f = setup(batches);
  const outcome = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await Promise.resolve();
  f.lifetime.abort();
  await outcome;
  expect(f.transport.execute).not.toHaveBeenCalled();
  held.resolve(undefined);
  await blocker;
});
it("reports bounded queue saturation as retryable and succeeds on an explicit retry", async () => {
  const batches = createReadBatches(),
    held = deferredAuth<void>(),
    active = new AbortController();
  const blocker = batches.run(() => held.promise, active.signal);
  const queued = Array.from({ length: 6 }, () =>
    batches.run(async () => undefined, active.signal),
  );
  const f = setup(batches);
  try {
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      sharing: null,
    });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    held.resolve(undefined);
    await Promise.all([blocker, ...queued]);
  }
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});

it("treats an empty authorized sharing as ready without restoring prior invitations", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    invitations: [],
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ invitations: [] });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    sharing: { invitations: [] },
    error: null,
  });
});
it("retains the highest observed budget revision across close and explicit invalidation", async () => {
  const f = setup();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 20,
  });
  await f.owner.refresh();
  f.owner.close();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 19,
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  f.owner.invalidate(platformError("denied"));
  await expect(f.owner.refresh(1)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 21,
    invitations: [],
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({
    scopeRevision: 21,
    invitations: [],
  });
});
it("deduplicates a refresh requested reentrantly by a loading observer", async () => {
  const f = setup();
  let reentrant: ReturnType<typeof f.owner.refresh> | undefined;
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "loading")
      reentrant = f.owner.refresh();
  });
  const pending = f.owner.refresh();
  expect(reentrant).toBe(pending);
  await pending;
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});

it("rejects a reentrant revision floor raised while publishing ready state", async () => {
  const f = setup();
  let raised = false,
    reentrant: ReturnType<typeof f.owner.refresh> | undefined,
    afterRaise: ReturnType<typeof f.owner.getSnapshot> | undefined;
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 20,
  });
  const unsubscribe = f.owner.subscribe(() => {
    if (!raised && f.owner.getSnapshot().status === "ready") {
      raised = true;
      reentrant = f.owner.refresh(21);
      afterRaise = f.owner.getSnapshot();
    }
  });
  const pending = f.owner.refresh();
  await expect(pending).rejects.toMatchObject({ code: "retry_later" });
  expect(reentrant).toBe(pending);
  expect(afterRaise).toMatchObject({ status: "loading", sharing: null });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  unsubscribe();
  f.transport.execute.mockResolvedValue({
    ...invitationFixture(),
    scopeRevision: 21,
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ scopeRevision: 21 });
});

it("detaches budget identity and refuses malformed or foreign budget requests", async () => {
  const f = setup(),
    request = { budgetId: invitationId(20) };
  const owner = createBudgetSharingInvitationsSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    data: f.data,
    request,
  });
  cleanups.push(owner.dispose);
  request.budgetId = invitationId(90);
  await owner.refresh();
  expect(f.transport.execute.mock.calls[0]![0].request).toEqual({
    budgetId: invitationId(20),
  });
  expect(() =>
    createBudgetSharingInvitationsSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      data: f.data,
      request: { budgetId: "invalid" },
    }),
  ).toThrow();
  f.transport.execute.mockResolvedValue(
    sharingInvitationsFixture(f.context.userId, invitationId(90)),
  );
  await expect(owner.refresh()).rejects.toMatchObject({ code: "retry_later" });
  expect(owner.getSnapshot().sharing).toBeNull();
});
it("isolates two budget readers within the same instance and account lifetime", async () => {
  const f = setup();
  const owner = createBudgetSharingInvitationsSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    data: f.data,
    request: { budgetId: invitationId(90) },
  });
  cleanups.push(owner.dispose);
  f.transport.execute.mockImplementation(async ({ request }) =>
    sharingInvitationsFixture(
      f.context.userId,
      (request as { budgetId: string }).budgetId,
    ),
  );
  await Promise.all([f.owner.refresh(), owner.refresh()]);
  f.owner.close();
  expect(owner.getSnapshot().sharing?.budgetId).toBe(invitationId(90));
});
it("bounds a stalled sharing read through the actual adapter deadline", async () => {
  const f = setup();
  vi.useFakeTimers();
  f.transport.execute.mockImplementation(async () => new Promise(() => {}));
  const outcome = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  await vi.advanceTimersByTimeAsync(1001);
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    sharing: null,
  });
  expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
});
