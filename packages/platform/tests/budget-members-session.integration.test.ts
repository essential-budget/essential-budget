import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { budgetMembersRequestSchema } from "@essential-budget/core";
import { createBudgetMembersSession } from "../src/budget-members-session.js";
import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  memberAdapter,
  memberFixture,
  memberId,
  memberRequest,
} from "./budget-members-fixture.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(
  readBatches?: ReadBatches,
  identities?: { connectionId: string; userId: string },
) {
  const f = memberAdapter(
      async () => memberFixture(identities?.userId),
      "hosted",
      identities,
    ),
    lifetime = new AbortController();
  const owner = createBudgetMembersSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    request: memberRequest,
    ...(readBatches ? { readBatches } : {}),
  });
  cleanups.push(() => {
    owner.dispose();
    f.scope.clear();
  });
  return { ...f, lifetime, owner };
}
it("deduplicates pending reads and publishes one immutable accepted roster", async () => {
  const f = setup(),
    held = deferredAuth<unknown>(),
    listener = vi.fn();
  f.transport.execute.mockImplementation(async () => held.promise);
  const unsubscribe = f.owner.subscribe(listener);
  expect(f.owner.getSnapshot()).toEqual({
    status: "idle",
    roster: null,
    error: null,
  });
  const pending = f.owner.refresh();
  expect(f.owner.refresh()).toBe(pending);
  expect(f.owner.getSnapshot()).toEqual({
    status: "loading",
    roster: null,
    error: null,
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  held.resolve(memberFixture());
  const result = await pending;
  expect(f.owner.getSnapshot()).toEqual({
    status: "ready",
    roster: result,
    error: null,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.members)).toBe(true);
  expect(Object.isFrozen(result.members[0])).toBe(true);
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
  held.resolve({ ...memberFixture(), scopeRevision: 2 });
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    roster: null,
  });
  f.owner.close();
  f.transport.execute.mockResolvedValue({
    ...memberFixture(),
    scopeRevision: 2,
  });
  await expect(f.owner.refresh(1)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.transport.execute.mockResolvedValue({
    ...memberFixture(),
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
  f.transport.execute.mockResolvedValue({ ...memberFixture(), members: [] });
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    roster: null,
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
  f.transport.execute.mockResolvedValue(memberFixture());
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
      roster: null,
      error: { code },
    });
    expect(f.transport.execute).toHaveBeenCalledTimes(2);
    f.transport.execute.mockResolvedValue(memberFixture());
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
    expect(f.owner.getSnapshot().roster).toBeNull();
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
    expect(f.owner.getSnapshot()).toMatchObject({ status, roster: null });
    held.resolve(memberFixture());
    await Promise.resolve();
    expect(f.owner.getSnapshot()).toMatchObject({ status, roster: null });
    expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
  },
);
it("retires an idle roster on lifetime loss and removes its listeners", async () => {
  const f = setup(),
    listener = vi.fn();
  await f.owner.refresh();
  const unsubscribe = f.owner.subscribe(listener);
  f.lifetime.abort();
  expect(f.owner.getSnapshot()).toEqual({
    status: "closed",
    roster: null,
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
  const current = memberFixture();
  current.members[0]!.email = "current@example.invalid";
  f.transport.execute.mockResolvedValue(current);
  const next = f.owner.refresh();
  await old;
  await next;
  held.resolve(memberFixture());
  await Promise.resolve();
  expect(f.owner.getSnapshot().roster?.members[0]?.email).toBe(
    "current@example.invalid",
  );
});
it("isolates restored IDs across group and account owners", async () => {
  const a = setup(),
    b = setup(undefined, { connectionId: memberId(30), userId: memberId(1) }),
    c = setup(undefined, { connectionId: memberId(31), userId: memberId(32) });
  await Promise.all([a.owner.refresh(), b.owner.refresh(), c.owner.refresh()]);
  expect(a.owner.getSnapshot().roster).not.toBe(b.owner.getSnapshot().roster);
  a.lifetime.abort();
  expect(a.owner.getSnapshot().roster).toBeNull();
  expect(b.owner.getSnapshot().roster).toEqual(memberFixture());
  expect(c.owner.getSnapshot().roster).toEqual(memberFixture(memberId(32)));
});
it("keeps two budget owners independent within one authenticated session", async () => {
  const f = setup(),
    secondLifetime = new AbortController();
  const second = createBudgetMembersSession({
    context: f.context,
    lifetime: secondLifetime.signal,
    data: f.data,
    request: { budgetId: memberId(21) },
  });
  cleanups.push(second.dispose);
  f.transport.execute.mockImplementation(async (call) =>
    memberFixture(
      f.context.userId,
      budgetMembersRequestSchema.parse(call.request).budgetId,
    ),
  );
  await Promise.all([f.owner.refresh(), second.refresh()]);
  expect(f.owner.getSnapshot().roster?.budgetId).toBe(memberId(20));
  expect(second.getSnapshot().roster?.budgetId).toBe(memberId(21));
  f.owner.close();
  expect(f.owner.getSnapshot().roster).toBeNull();
  expect(second.getSnapshot().roster?.budgetId).toBe(memberId(21));
});
it("honors already-aborted lifetimes without transport or listener effects", async () => {
  const f = setup(),
    lifetime = new AbortController();
  lifetime.abort();
  const owner = createBudgetMembersSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    request: memberRequest,
  });
  const listener = vi.fn(),
    unsubscribe = owner.subscribe(listener);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  unsubscribe();
  expect(owner.getSnapshot().status).toBe("closed");
  expect(listener).not.toHaveBeenCalled();
  expect(f.transport.execute).not.toHaveBeenCalled();
});
it("validates and detaches caller scope and the chosen budget before effect ownership", async () => {
  const f = setup();
  for (const request of [
    null,
    {},
    { budgetId: "invalid" },
    { ...memberRequest, actorId: memberId(9) },
  ])
    expect(() =>
      createBudgetMembersSession({
        context: f.context,
        lifetime: f.lifetime.signal,
        data: f.data,
        request,
      }),
    ).toThrow();
  expect(() =>
    createBudgetMembersSession({
      context: { ...f.context, mode: "local" },
      lifetime: f.lifetime.signal,
      data: f.data,
      request: memberRequest,
    }),
  ).toThrow();
  const context = { ...f.context },
    request = { ...memberRequest };
  const owner = createBudgetMembersSession({
    context,
    lifetime: f.lifetime.signal,
    data: f.data,
    request,
  });
  cleanups.push(owner.dispose);
  context.userId = memberId(99);
  request.budgetId = memberId(98);
  await owner.refresh();
  expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
    context: f.context,
    request: memberRequest,
  });
});
it.each(["actor", "budget"] as const)(
  "refuses a valid-shaped foreign %s even through an injected data port",
  async (kind) => {
    const f = setup(),
      result =
        kind === "actor"
          ? memberFixture(memberId(9))
          : memberFixture(memberId(1), memberId(9));
    const owner = createBudgetMembersSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      data: { readBudgetMembers: vi.fn(async () => result) },
      request: memberRequest,
    });
    cleanups.push(owner.dispose);
    await expect(owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      roster: null,
    });
  },
);
it("normalizes explicit invalidation without retaining data or private diagnostics", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(new Error("Synthetic private detail"));
  expect(f.owner.getSnapshot()).toEqual({
    status: "error",
    roster: null,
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
it("cancels queued member reads through existing shared admission", async () => {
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
      roster: null,
    });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    held.resolve(undefined);
    await Promise.all([blocker, ...queued]);
  }
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});

it("rejects a reentrant revision floor raised while publishing ready state", async () => {
  const f = setup();
  let raised = false,
    reentrant: ReturnType<typeof f.owner.refresh> | undefined,
    afterRaise: ReturnType<typeof f.owner.getSnapshot> | undefined;
  f.transport.execute.mockResolvedValue({
    ...memberFixture(),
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
  expect(afterRaise).toMatchObject({ status: "loading", roster: null });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    roster: null,
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  unsubscribe();
  f.transport.execute.mockResolvedValue({
    ...memberFixture(),
    scopeRevision: 21,
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ scopeRevision: 21 });
});
