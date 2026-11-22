import { expect, it, vi } from "vitest";
import {
  instanceInvitationsRequestSchema,
  type InstanceInvitationsPage,
  type InstanceInvitationsRequest,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createInstanceInvitationsSession } from "../src/instance-invitations-session.js";
import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  instanceInvitationsAdapter,
  instanceInvitationsFixture,
  instanceInvitationsId as id,
  instanceInvitationsStamp,
} from "./instance-invitations-fixture.js";

const cursor = (n: number) => ({
  id: id(501 + n),
  createdAt: instanceInvitationsStamp,
});
function page(n = 0, revision = 17): InstanceInvitationsPage {
  const value = instanceInvitationsFixture();
  value.items[0]!.id = id(501 + n);
  return {
    ...value,
    scopeRevision: revision,
    totalCount: 3,
    after: n === 0 ? null : cursor(n - 1),
    nextAfter: n === 2 ? null : cursor(n),
  };
}
function setup(
  reply: (
    request: InstanceInvitationsRequest,
    signal: AbortSignal,
  ) => Promise<InstanceInvitationsPage> = async (request) =>
    page(request.after === null ? 0 : request.after.id === id(501) ? 1 : 2),
  readBatches?: ReadBatches,
) {
  const f = instanceInvitationsAdapter(async () =>
    instanceInvitationsFixture(),
  );
  const lifetime = new AbortController();
  const execute: DataAdapter["readInstanceInvitations"] = async (
    _context,
    request,
    options = {},
  ) => {
    if (!options.signal) throw new Error("Missing synthetic read cancellation");
    return reply(
      instanceInvitationsRequestSchema.parse(request),
      options.signal,
    );
  };
  const read = vi.fn(execute);
  const input: Parameters<typeof createInstanceInvitationsSession>[0] = {
    context: { ...f.context },
    lifetime: lifetime.signal,
    data: { readInstanceInvitations: read },
    ...(readBatches ? { readBatches } : {}),
  };
  const owner = createInstanceInvitationsSession(input);
  return {
    ...f,
    lifetime,
    read,
    input,
    owner,
    cleanup() {
      owner.dispose();
      lifetime.abort();
      f.scope.clear();
    },
  };
}

it("loads exact explicit pages, coalesces active work and stops at complete history", async () => {
  const f = setup();
  const changed = vi.fn();
  const unsubscribe = f.owner.subscribe(changed);
  try {
    expect(f.owner.getSnapshot()).toEqual({
      status: "idle",
      invitations: null,
      error: null,
    });
    const first = f.owner.refresh();
    expect(f.owner.refresh()).toBe(first);
    expect(f.owner.loadMore()).toBe(first);
    expect(f.owner.getSnapshot().status).toBe("loading");
    const initial = await first;
    expect(initial.items).toHaveLength(1);
    expect(f.read).toHaveBeenCalledTimes(1);
    const second = f.owner.loadMore();
    expect(f.owner.loadMore()).toBe(second);
    expect(f.owner.getSnapshot()).toEqual({
      status: "loading",
      invitations: initial,
      error: null,
    });
    expect((await second).items).toHaveLength(2);
    const complete = await f.owner.loadMore();
    expect(complete.items.map((row) => row.id)).toEqual([
      id(501),
      id(502),
      id(503),
    ]);
    expect(await f.owner.loadMore()).toBe(complete);
    expect(f.read).toHaveBeenCalledTimes(3);
    expect(f.read.mock.calls.map((call) => call[1])).toEqual([
      { after: null, expectedScopeRevision: null },
      { after: cursor(0), expectedScopeRevision: 17 },
      { after: cursor(1), expectedScopeRevision: 17 },
    ]);
    expect(changed).toHaveBeenCalledTimes(6);
    unsubscribe();
    f.owner.close();
    expect(changed).toHaveBeenCalledTimes(6);
  } finally {
    f.cleanup();
  }
});
it("represents empty authorized history and rejects invalid progression without dispatch", async () => {
  const empty = {
    ...instanceInvitationsFixture(),
    items: [],
    totalCount: 0,
  };
  const f = setup(async () => empty);
  try {
    await expect(f.owner.loadMore()).rejects.toMatchObject({
      code: "invalid_input",
    });
    for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN])
      await expect(f.owner.refresh(revision)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(f.read).not.toHaveBeenCalled();
    expect((await f.owner.refresh()).items).toEqual([]);
    await f.owner.loadMore();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.owner.getSnapshot().status).toBe("ready");
  } finally {
    f.cleanup();
  }
});
it("captures context, data methods, scheduler and parent lifetime before caller replacement", async () => {
  const batches = createReadBatches();
  const scheduled = vi.spyOn(batches, "run");
  const f = setup(undefined, batches);
  const replacement = new AbortController();
  const refused = vi.fn(async () => {
    throw new Error("Replaced synthetic effect");
  });
  try {
    f.input.context.userId = id(2);
    f.input.context.instanceId = id(4);
    f.input.data.readInstanceInvitations = refused;
    f.input.data = { readInstanceInvitations: refused };
    f.input.lifetime = replacement.signal;
    batches.run = refused;
    replacement.abort();
    expect((await f.owner.refresh()).actorId).toBe(id(1));
    expect(f.read.mock.calls[0]![0].userId).toBe(id(1));
    expect(f.read.mock.calls[0]![0].instanceId).toBe(id(3));
    expect(scheduled).toHaveBeenCalledTimes(1);
    expect(refused).not.toHaveBeenCalled();
    f.lifetime.abort();
    expect(f.owner.getSnapshot()).toEqual({
      status: "closed",
      invitations: null,
      error: null,
    });
  } finally {
    f.cleanup();
  }
});
it("retains detached immutable pages when the original reply later changes", async () => {
  const original = page();
  const f = setup(async (request) =>
    request.after === null ? original : page(1),
  );
  try {
    const first = await f.owner.refresh();
    original.items[0]!.version = 2;
    original.items[0]!.revokedAt = instanceInvitationsStamp;
    original.items[0]!.id = id(999);
    const next = await f.owner.loadMore();
    expect(next.items[0]).toEqual(first.items[0]);
    expect(next.items[0]!.id).toBe(id(501));
    expect(Object.isFrozen(next.items[0])).toBe(true);
    expect(next.items[0]).toMatchObject({ version: 1, revokedAt: null });
    expect(Object.isFrozen(next.nextAfter)).toBe(true);
    expect(() => Object.assign(first.items[0]!, { id: id(999) })).toThrow();
  } finally {
    f.cleanup();
  }
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "version_conflict",
  "retry_later",
] as const)(
  "withdraws all pages on %s and permits only an explicit retry",
  async (code) => {
    let failure = false;
    const f = setup(async () => {
      if (failure) throw platformError(code);
      return page();
    });
    try {
      await f.owner.refresh();
      failure = true;
      await expect(f.owner.loadMore()).rejects.toMatchObject({ code });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: ["denied", "unauthenticated", "membership_required"].includes(
          code,
        )
          ? "denied"
          : "error",
        invitations: null,
        error: { code },
      });
      expect(f.read).toHaveBeenCalledTimes(2);
      failure = false;
      expect((await f.owner.refresh()).items).toHaveLength(1);
    } finally {
      f.cleanup();
    }
  },
);
it.each([
  "actor",
  "instance",
  "revision",
  "cursor",
  "malformed",
  "diagnostic",
] as const)(
  "rejects %s corruption at the owner boundary without retaining stale history",
  async (kind) => {
    const f = setup(async (request) => {
      if (request.after === null) return page();
      if (kind === "diagnostic")
        throw new Error("Synthetic private diagnostic");
      const result = page(1);
      if (kind === "actor") result.actorId = id(2);
      if (kind === "instance") result.instanceId = id(4);
      if (kind === "revision") result.scopeRevision = 18;
      if (kind === "cursor") result.after = null;
      if (kind === "malformed")
        Object.defineProperty(result, "items", { value: null });
      return result;
    });
    try {
      await f.owner.refresh();
      await expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        invitations: null,
        error: { code: "retry_later" },
      });
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
        "private diagnostic",
      );
    } finally {
      f.cleanup();
    }
  },
);
it.each(["close", "invalidate", "dispose", "parent"] as const)(
  "fences late replies after %s",
  async (kind) => {
    const held = deferredAuth<InstanceInvitationsPage>();
    const f = setup(async () => held.promise);
    try {
      const outcome = expect(f.owner.refresh()).rejects.toMatchObject({
        code: "cancelled",
      });
      await Promise.resolve();
      if (kind === "close") f.owner.close();
      else if (kind === "invalidate")
        f.owner.invalidate(platformError("denied"));
      else if (kind === "dispose") f.owner.dispose();
      else f.lifetime.abort();
      await outcome;
      expect(f.read.mock.calls[0]![2]!.signal!.aborted).toBe(true);
      const state = f.owner.getSnapshot();
      expect(state.invitations).toBeNull();
      expect(state.status).toBe(
        kind === "close" ? "idle" : kind === "invalidate" ? "denied" : "closed",
      );
      held.resolve(page());
      await Promise.resolve();
      expect(f.owner.getSnapshot()).toBe(state);
    } finally {
      f.cleanup();
    }
  },
);
it("supersedes a held continuation with a fresh revision and never merges the old page", async () => {
  const held = deferredAuth<InstanceInvitationsPage>();
  let revision = 17;
  const f = setup(async (request) =>
    request.after === null ? page(0, revision) : held.promise,
  );
  try {
    await f.owner.refresh();
    const pending = expect(f.owner.loadMore()).rejects.toMatchObject({
      code: "cancelled",
    });
    await Promise.resolve();
    revision = 18;
    const fresh = f.owner.refresh(18);
    expect(f.owner.getSnapshot().invitations).toBeNull();
    await pending;
    expect((await fresh).scopeRevision).toBe(18);
    held.resolve(page(1));
    await Promise.resolve();
    expect(f.owner.getSnapshot().invitations?.items).toHaveLength(1);
    f.owner.close();
    revision = 17;
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    revision = 18;
    await expect(f.owner.refresh()).resolves.toMatchObject({
      scopeRevision: 18,
    });
  } finally {
    f.cleanup();
  }
});
it("handles a newer revision learned by a ready subscriber without an automatic retry loop", async () => {
  let revision = 17;
  const f = setup(async () => page(0, revision));
  let nested: Promise<unknown> | undefined;
  const unsubscribe = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().invitations?.scopeRevision === 17)
      nested = f.owner.refresh(18).catch((error: unknown) => error);
  });
  try {
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(nested).resolves.toMatchObject({ code: "retry_later" });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      invitations: null,
    });
    expect(f.read).toHaveBeenCalledTimes(1);
    revision = 18;
    expect((await f.owner.refresh()).scopeRevision).toBe(18);
  } finally {
    unsubscribe();
    f.cleanup();
  }
});
it.each(["loading", "ready"] as const)(
  "does not resurrect state after a reentrant %s subscriber disposes",
  async (status) => {
    const f = setup();
    f.owner.subscribe(() => {
      if (f.owner.getSnapshot().status === status) f.owner.dispose();
    });
    try {
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.owner.getSnapshot()).toEqual({
        status: "closed",
        invitations: null,
        error: null,
      });
      expect(f.read).toHaveBeenCalledTimes(status === "loading" ? 0 : 1);
      f.owner.close();
      f.owner.invalidate(new Error("Ignored after retirement"));
      f.owner.dispose();
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "cancelled",
      });
      await expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "cancelled",
      });
      f.owner.subscribe(vi.fn())();
    } finally {
      f.cleanup();
    }
  },
);
it.each(["refresh", "close", "invalidate"] as const)(
  "does not resurrect state when %s aborts a read whose callback disposes the owner",
  async (action) => {
    const held = deferredAuth<InstanceInvitationsPage>();
    const f = setup(async (request, signal) => {
      if (request.after === null) return page();
      signal.addEventListener("abort", () => f.owner.dispose(), { once: true });
      return held.promise;
    });
    try {
      await f.owner.refresh();
      const old = expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "cancelled",
      });
      await Promise.resolve();
      if (action === "refresh")
        await expect(f.owner.refresh(18)).rejects.toMatchObject({
          code: "cancelled",
        });
      else if (action === "close") f.owner.close();
      else f.owner.invalidate(platformError("denied"));
      await old;
      expect(f.owner.getSnapshot()).toEqual({
        status: "closed",
        invitations: null,
        error: null,
      });
      expect(f.read).toHaveBeenCalledTimes(2);
      held.resolve(page(1));
    } finally {
      f.cleanup();
    }
  },
);
it.each(["close", "invalidate"] as const)(
  "preserves a newer refresh started by the %s abort callback",
  async (action) => {
    const held = deferredAuth<InstanceInvitationsPage>();
    let revision = 17;
    let nested: Promise<unknown> | undefined;
    const f = setup(async (request, signal) => {
      if (request.after === null) return page(0, revision);
      signal.addEventListener(
        "abort",
        () => {
          nested = f.owner.refresh(18);
        },
        { once: true },
      );
      return held.promise;
    });
    try {
      await f.owner.refresh();
      const old = expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "cancelled",
      });
      await Promise.resolve();
      revision = 18;
      if (action === "close") f.owner.close();
      else f.owner.invalidate(platformError("denied"));
      expect(f.owner.getSnapshot().status).toBe("loading");
      await old;
      await expect(nested).resolves.toMatchObject({ scopeRevision: 18 });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        invitations: { scopeRevision: 18 },
      });
      expect(f.read).toHaveBeenCalledTimes(3);
      held.resolve(page(1));
    } finally {
      f.cleanup();
    }
  },
);
it("cancels queued reads before effect admission and releases the shared scheduler", async () => {
  const batches = createReadBatches(),
    held = deferredAuth<void>(),
    blocker = new AbortController();
  const busy = batches.run(() => held.promise, blocker.signal);
  const f = setup(undefined, batches);
  try {
    const pending = expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await Promise.resolve();
    f.owner.close();
    await pending;
    expect(f.read).not.toHaveBeenCalled();
    held.resolve();
    await busy;
    expect((await f.owner.refresh()).items).toHaveLength(1);
    f.owner.invalidate(new Error("Synthetic private diagnostic"));
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      invitations: null,
      error: { code: "retry_later" },
    });
  } finally {
    held.resolve();
    blocker.abort();
    f.cleanup();
  }
});
it("refuses local construction and never reads under a retired parent", async () => {
  const f = setup();
  try {
    expect(() =>
      createInstanceInvitationsSession({
        ...f.input,
        context: { ...f.input.context, mode: "local" },
      }),
    ).toThrow(expect.objectContaining({ code: "capability_unavailable" }));
    f.lifetime.abort();
    const retired = createInstanceInvitationsSession(f.input);
    expect(retired.getSnapshot().status).toBe("closed");
    await expect(retired.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.read).not.toHaveBeenCalled();
    retired.dispose();
  } finally {
    f.cleanup();
  }
});
