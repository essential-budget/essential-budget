import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createInvitationBlocksSession } from "../src/invitation-blocks-session.js";
import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  blockAdapter,
  blockFixture,
  blockId,
} from "./invitation-blocks-fixture.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(
  readBatches?: ReadBatches,
  identities?: { connectionId: string; userId: string },
) {
  const f = blockAdapter(
      async () => blockFixture(identities?.userId),
      "hosted",
      identities,
    ),
    lifetime = new AbortController();
  const owner = createInvitationBlocksSession({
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
it("deduplicates pending reads and publishes one immutable private block listing", async () => {
  const f = setup(),
    held = deferredAuth<unknown>(),
    listener = vi.fn();
  f.transport.execute.mockImplementation(async () => held.promise);
  const unsubscribe = f.owner.subscribe(listener);
  expect(f.owner.getSnapshot()).toEqual({
    status: "idle",
    listing: null,
    error: null,
  });
  const pending = f.owner.refresh();
  expect(f.owner.refresh()).toBe(pending);
  expect(f.owner.getSnapshot()).toEqual({
    status: "loading",
    listing: null,
    error: null,
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(1));
  held.resolve(blockFixture());
  const result = await pending;
  expect(f.owner.getSnapshot()).toEqual({
    status: "ready",
    listing: result,
    error: null,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.blocks)).toBe(true);
  expect(Object.isFrozen(result.blocks[0])).toBe(true);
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
  held.resolve({ ...blockFixture(), scopeRevision: 2 });
  await outcome;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
  });
  f.owner.close();
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
    scopeRevision: 2,
  });
  await expect(f.owner.refresh(1)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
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
    ...blockFixture(),
    blocks: null,
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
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
  f.transport.execute.mockResolvedValue(blockFixture());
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
      listing: null,
      error: { code },
    });
    expect(f.transport.execute).toHaveBeenCalledTimes(2);
    f.transport.execute.mockResolvedValue(blockFixture());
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
    expect(f.owner.getSnapshot().listing).toBeNull();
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
    expect(f.owner.getSnapshot()).toMatchObject({ status, listing: null });
    held.resolve(blockFixture());
    await Promise.resolve();
    expect(f.owner.getSnapshot()).toMatchObject({ status, listing: null });
    expect(f.transport.execute.mock.calls[1]![0].signal.aborted).toBe(true);
  },
);
it("retires an idle listing on lifetime loss and removes its listeners", async () => {
  const f = setup(),
    listener = vi.fn();
  await f.owner.refresh();
  const unsubscribe = f.owner.subscribe(listener);
  f.lifetime.abort();
  expect(f.owner.getSnapshot()).toEqual({
    status: "closed",
    listing: null,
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
  const current = blockFixture();
  current.blocks[0]!.blockedEmail = "current@example.invalid";
  f.transport.execute.mockResolvedValue(current);
  const next = f.owner.refresh();
  await old;
  await next;
  held.resolve(blockFixture());
  await Promise.resolve();
  expect(f.owner.getSnapshot().listing?.blocks[0]?.blockedEmail).toBe(
    "current@example.invalid",
  );
});
it("isolates restored IDs across group and account owners", async () => {
  const a = setup(),
    b = setup(undefined, {
      connectionId: blockId(30),
      userId: blockId(1),
    }),
    c = setup(undefined, {
      connectionId: blockId(31),
      userId: blockId(32),
    });
  await Promise.all([a.owner.refresh(), b.owner.refresh(), c.owner.refresh()]);
  expect(a.owner.getSnapshot().listing).not.toBe(b.owner.getSnapshot().listing);
  a.lifetime.abort();
  expect(a.owner.getSnapshot().listing).toBeNull();
  expect(b.owner.getSnapshot().listing).toEqual(blockFixture());
  expect(c.owner.getSnapshot().listing).toEqual(blockFixture(blockId(32)));
});
it("honors already-aborted lifetimes without transport or listener effects", async () => {
  const f = setup(),
    lifetime = new AbortController();
  lifetime.abort();
  const owner = createInvitationBlocksSession({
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
      createInvitationBlocksSession({
        context,
        lifetime: f.lifetime.signal,
        data: f.data,
      }),
    ).toThrow();
  const context = { ...f.context },
    owner = createInvitationBlocksSession({
      context,
      lifetime: f.lifetime.signal,
      data: f.data,
    });
  cleanups.push(owner.dispose);
  context.userId = blockId(99);
  await owner.refresh();
  expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
    context: f.context,
    request: {},
  });
});
it("refuses a foreign actor even through an injected data port", async () => {
  const f = setup(),
    owner = createInvitationBlocksSession({
      context: f.context,
      lifetime: f.lifetime.signal,
      data: {
        readInvitationBlocks: vi.fn(async () => blockFixture(blockId(9))),
      },
    });
  cleanups.push(owner.dispose);
  await expect(owner.refresh()).rejects.toMatchObject({ code: "retry_later" });
  expect(owner.getSnapshot()).toMatchObject({ status: "error", listing: null });
});
it("normalizes explicit invalidation without retaining data or private diagnostics", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(new Error("Synthetic private detail"));
  expect(f.owner.getSnapshot()).toEqual({
    status: "error",
    listing: null,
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
it("cancels queued private block reads through existing shared admission", async () => {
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
      listing: null,
    });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    held.resolve(undefined);
    await Promise.all([blocker, ...queued]);
  }
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});

it("treats an empty authorized listing as ready without restoring prior blocks", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
    blocks: [],
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ blocks: [] });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    listing: { blocks: [] },
    error: null,
  });
});
it("retains the highest observed personal revision across close and explicit invalidation", async () => {
  const f = setup();
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
    scopeRevision: 20,
  });
  await f.owner.refresh();
  f.owner.close();
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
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
    ...blockFixture(),
    scopeRevision: 21,
    blocks: [],
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({
    scopeRevision: 21,
    blocks: [],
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
    ...blockFixture(),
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
  expect(afterRaise).toMatchObject({ status: "loading", listing: null });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  unsubscribe();
  f.transport.execute.mockResolvedValue({
    ...blockFixture(),
    scopeRevision: 21,
  });
  await expect(f.owner.refresh()).resolves.toMatchObject({ scopeRevision: 21 });
});
