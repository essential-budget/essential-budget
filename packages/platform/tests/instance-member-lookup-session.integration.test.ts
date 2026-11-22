import { expect, it, vi } from "vitest";
import {
  instanceMemberLookupRequestSchema,
  type InstanceMemberLookupRequest,
  type InstanceMemberLookupResult,
} from "@essential-budget/core/instance-member-lookup";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createInstanceMemberLookupSession } from "../src/instance-member-lookup-session.js";
import { createReadBatches, type ReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  memberLookupAdapter,
  memberLookupResult,
  memberLookupId as id,
  memberLookupRequest as request,
} from "./instance-member-lookup-fixture.js";

type Reply = (
  request: InstanceMemberLookupRequest,
  signal: AbortSignal,
) => Promise<InstanceMemberLookupResult>;
function setup(
  reply: Reply = async (input) => memberLookupResult(input.email),
  readBatches?: ReadBatches,
) {
  const f = memberLookupAdapter(async () => memberLookupResult()),
    lifetime = new AbortController();
  const execute: DataAdapter["lookupInstanceMember"] = async (
    _context,
    input,
    options = {},
  ) => {
    if (!options.signal) throw new Error("Missing synthetic read cancellation");
    return reply(
      instanceMemberLookupRequestSchema.parse(input),
      options.signal,
    );
  };
  const read = vi.fn(execute);
  const input: Parameters<typeof createInstanceMemberLookupSession>[0] = {
    context: { ...f.context },
    lifetime: lifetime.signal,
    data: { lookupInstanceMember: read },
    ...(readBatches ? { readBatches } : {}),
  };
  const owner = createInstanceMemberLookupSession(input);
  return {
    ...f,
    input,
    lifetime,
    read,
    owner,
    cleanup() {
      owner.dispose();
      lifetime.abort();
      f.scope.clear();
    },
  };
}
it("coalesces one normalized active address, freezes selection and reads again on a fresh request", async () => {
  const f = setup(),
    changed = vi.fn(),
    unsubscribe = f.owner.subscribe(changed);
  try {
    expect(f.owner.getSnapshot()).toEqual({
      status: "idle",
      request: null,
      result: null,
      error: null,
    });
    const first = f.owner.lookup({ email: " MEMBER2@EXAMPLE.TEST " });
    expect(f.owner.lookup(request)).toBe(first);
    expect(f.owner.getSnapshot()).toEqual({
      status: "loading",
      request,
      result: null,
      error: null,
    });
    const result = await first;
    expect(f.owner.getSnapshot()).toEqual({
      status: "ready",
      request,
      result,
      error: null,
    });
    for (const value of [
      f.owner.getSnapshot(),
      f.owner.getSnapshot().request,
      result,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    if (result.status !== "found") throw new Error("Expected synthetic member");
    expect(Object.isFrozen(result.target)).toBe(true);
    await f.owner.lookup(request);
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenCalledTimes(4);
    unsubscribe();
    f.owner.close();
    expect(changed).toHaveBeenCalledTimes(4);
  } finally {
    f.cleanup();
  }
});
it.each(["not-found", "ambiguous"] as const)(
  "retains %s as an authorized ready result",
  async (status) => {
    const f = setup(async () => ({
      actorId: id(1),
      instanceId: id(3),
      email: request.email,
      status,
    }));
    try {
      expect((await f.owner.lookup(request)).status).toBe(status);
      expect(f.owner.getSnapshot().status).toBe("ready");
      expect(f.owner.getSnapshot().error).toBeNull();
    } finally {
      f.cleanup();
    }
  },
);
it("captures context, read and scheduler methods before caller mutation", async () => {
  const batches = createReadBatches(),
    f = setup(undefined, batches),
    replaced = vi.fn(async () => memberLookupResult());
  try {
    f.input.context.userId = id(9);
    f.input.context.instanceId = id(8);
    f.input.data.lookupInstanceMember = replaced;
    f.input.data = { lookupInstanceMember: replaced };
    batches.run = vi.fn(async () => {
      throw new Error("Replaced synthetic scheduler");
    });
    f.input.readBatches = batches;
    expect(await f.owner.lookup(request)).toEqual(memberLookupResult());
    expect(replaced).not.toHaveBeenCalled();
    expect(batches.run).not.toHaveBeenCalled();
    expect(f.read.mock.calls[0]?.[0]).toEqual(f.context);
  } finally {
    f.cleanup();
  }
});
it("replaces pending selection, clears prior facts immediately and suppresses a late old reply", async () => {
  const held = deferredAuth<InstanceMemberLookupResult>();
  const f = setup(async (input) =>
    input.email === request.email
      ? held.promise
      : memberLookupResult(input.email),
  );
  try {
    const first = expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
    const next = f.owner.lookup({ email: "another@example.test" });
    expect(f.owner.getSnapshot().result).toBeNull();
    await first;
    expect((await next).email).toBe("another@example.test");
    held.resolve(memberLookupResult());
    await Promise.resolve();
    expect(f.owner.getSnapshot().result?.email).toBe("another@example.test");
  } finally {
    f.cleanup();
  }
});
it.each(["pending", "ready"] as const)(
  "invalid input retires %s selection without another read",
  async (phase) => {
    const held = deferredAuth<InstanceMemberLookupResult>(),
      f = setup(async () =>
        phase === "pending" ? held.promise : memberLookupResult(),
      );
    try {
      const pending = f.owner.lookup(request);
      const outcome =
        phase === "pending"
          ? expect(pending).rejects.toMatchObject({ code: "cancelled" })
          : pending;
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
      if (phase === "ready") await outcome;
      await expect(
        f.owner.lookup({ email: "bad", password: "synthetic" }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await outcome;
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        request: null,
        result: null,
        error: { code: "invalid_input" },
      });
      expect(f.read).toHaveBeenCalledTimes(1);
      held.resolve(memberLookupResult());
    } finally {
      f.cleanup();
    }
  },
);
it.each(["close", "invalidate", "dispose", "parent"] as const)(
  "%s withdraws selection and interrupts an uncooperative read",
  async (action) => {
    const held = deferredAuth<InstanceMemberLookupResult>(),
      f = setup(async () => held.promise);
    try {
      const outcome = expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
      if (action === "parent") f.lifetime.abort();
      else if (action === "invalidate")
        f.owner.invalidate(platformError("denied"));
      else f.owner[action]();
      await outcome;
      expect(f.read.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
      expect(f.owner.getSnapshot().result).toBeNull();
      expect(f.owner.getSnapshot().status).toBe(
        action === "close"
          ? "idle"
          : action === "invalidate"
            ? "denied"
            : "closed",
      );
      held.resolve(memberLookupResult());
      await Promise.resolve();
      expect(f.owner.getSnapshot().result).toBeNull();
      if (action === "dispose" || action === "parent") {
        await expect(f.owner.lookup(request)).rejects.toMatchObject({
          code: "cancelled",
        });
        const listener = vi.fn();
        const remove = f.owner.subscribe(listener);
        f.owner.close();
        f.owner.invalidate(platformError("denied"));
        remove();
        expect(listener).not.toHaveBeenCalled();
      }
    } finally {
      f.cleanup();
    }
  },
);
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "retry_later",
] as const)(
  "preserves and freezes %s state and allows explicit recovery",
  async (code) => {
    let failed = true;
    const f = setup(async () => {
      if (failed) throw platformError(code);
      return memberLookupResult();
    });
    try {
      await expect(f.owner.lookup(request)).rejects.toMatchObject({ code });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: code === "retry_later" ? "error" : "denied",
        result: null,
        request: null,
        error: { code },
      });
      expect(Object.isFrozen(f.owner.getSnapshot().error)).toBe(true);
      expect(Object.isFrozen(f.owner.getSnapshot().error?.parameters)).toBe(
        true,
      );
      expect(f.read).toHaveBeenCalledTimes(1);
      failed = false;
      await expect(f.owner.lookup(request)).resolves.toEqual(
        memberLookupResult(),
      );
    } finally {
      f.cleanup();
    }
  },
);
it("sanitizes an unknown effect failure without exposing its private diagnostics", async () => {
  const f = setup(async () => {
    throw new Error("synthetic private diagnostic");
  });
  try {
    await expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain("private");
  } finally {
    f.cleanup();
  }
});
it.each(["actor", "instance", "address", "private"] as const)(
  "rejects a structurally compatible but %s reply",
  async (kind) => {
    const f = setup(async () =>
      kind === "actor"
        ? { ...memberLookupResult(), actorId: id(8) }
        : kind === "instance"
          ? { ...memberLookupResult(), instanceId: id(9) }
          : kind === "address"
            ? memberLookupResult("different@example.test")
            : { ...memberLookupResult(), password: "synthetic private" },
    );
    try {
      await expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().result).toBeNull();
    } finally {
      f.cleanup();
    }
  },
);
it.each(["close", "dispose", "replace"] as const)(
  "ready publication cannot return a retired result after synchronous %s",
  async (action) => {
    const f = setup();
    let replacement: Promise<InstanceMemberLookupResult> | undefined;
    const unsubscribe = f.owner.subscribe(() => {
      if (
        f.owner.getSnapshot().status !== "ready" ||
        f.owner.getSnapshot().result?.email !== request.email
      )
        return;
      if (action === "replace")
        replacement = f.owner.lookup({ email: "new@example.test" });
      else f.owner[action]();
    });
    try {
      await expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      if (action === "replace") {
        await expect(replacement).resolves.toMatchObject({
          email: "new@example.test",
        });
        expect(f.owner.getSnapshot().result?.email).toBe("new@example.test");
      } else expect(f.owner.getSnapshot().result).toBeNull();
    } finally {
      unsubscribe();
      f.cleanup();
    }
  },
);
it.each(["close", "invalidate", "replace"] as const)(
  "abort callbacks can replace %s work without stale state publication",
  async (action) => {
    const held = deferredAuth<InstanceMemberLookupResult>();
    let replacement: Promise<InstanceMemberLookupResult> | undefined;
    const f = setup(async (input, signal) => {
      if (input.email !== request.email) return memberLookupResult(input.email);
      signal.addEventListener(
        "abort",
        () => {
          replacement = f.owner.lookup({ email: "last@example.test" });
        },
        { once: true },
      );
      return held.promise;
    });
    try {
      const first = expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
      let intermediate: Promise<void> | undefined;
      if (action === "close") f.owner.close();
      else if (action === "invalidate")
        f.owner.invalidate(platformError("denied"));
      else
        intermediate = expect(
          f.owner.lookup({ email: "middle@example.test" }),
        ).rejects.toMatchObject({ code: "cancelled" });
      await first;
      await intermediate;
      await expect(replacement).resolves.toMatchObject({
        email: "last@example.test",
      });
      expect(f.owner.getSnapshot().result?.email).toBe("last@example.test");
      held.resolve(memberLookupResult());
    } finally {
      f.cleanup();
    }
  },
);
it("a synchronous loading subscriber can retire the owner before dispatch", async () => {
  const f = setup();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "loading") f.owner.dispose();
  });
  try {
    await expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot().status).toBe("closed");
  } finally {
    f.cleanup();
  }
});
it("an error subscriber can start a fresh lookup without the original failure overwriting it", async () => {
  let first = true;
  const f = setup(async () => {
    if (first) {
      first = false;
      throw platformError("retry_later");
    }
    return memberLookupResult();
  });
  let recovery: Promise<InstanceMemberLookupResult> | undefined;
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "error")
      recovery = f.owner.lookup(request);
  });
  try {
    await expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(recovery).resolves.toEqual(memberLookupResult());
    expect(f.owner.getSnapshot().status).toBe("ready");
  } finally {
    f.cleanup();
  }
});
it("cancels queued batches before dispatch and can use the next available slot", async () => {
  const batches = createReadBatches(),
    held = deferredAuth<void>(),
    blocker = batches.run(() => held.promise, new AbortController().signal),
    f = setup(undefined, batches);
  try {
    const pending = expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    await Promise.resolve();
    f.owner.close();
    await pending;
    expect(f.read).not.toHaveBeenCalled();
    held.resolve();
    await blocker;
    await expect(f.owner.lookup(request)).resolves.toEqual(
      memberLookupResult(),
    );
  } finally {
    held.resolve();
    await blocker;
    f.cleanup();
  }
});
it("rejects local ownership and starts already-retired lifetimes closed", async () => {
  const f = setup(),
    aborted = new AbortController();
  aborted.abort();
  try {
    expect(() =>
      createInstanceMemberLookupSession({
        ...f.input,
        context: { ...f.context, mode: "local" },
      }),
    ).toThrow(expect.objectContaining({ code: "capability_unavailable" }));
    const owner = createInstanceMemberLookupSession({
      ...f.input,
      lifetime: aborted.signal,
    });
    expect(owner.getSnapshot().status).toBe("closed");
    await expect(owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.read).not.toHaveBeenCalled();
    owner.dispose();
  } finally {
    f.cleanup();
  }
});

it.each(["close", "invalidate", "dispose", "replace", "microtask"] as const)(
  "completion cleanup cannot return selection retired by %s",
  async (action) => {
    let replacement: Promise<InstanceMemberLookupResult> | undefined;
    const f = setup(async (input, signal) => {
      if (input.email === request.email && action !== "microtask")
        signal.addEventListener(
          "abort",
          () => {
            if (action === "replace")
              replacement = f.owner.lookup({
                email: "replacement@example.test",
              });
            else if (action === "invalidate")
              f.owner.invalidate(platformError("denied"));
            else f.owner[action]();
          },
          { once: true },
        );
      return memberLookupResult(input.email);
    });
    if (action === "microtask")
      f.owner.subscribe(() => {
        if (f.owner.getSnapshot().status === "ready")
          queueMicrotask(() => f.owner.close());
      });
    try {
      await expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      if (action === "replace") {
        await expect(replacement).resolves.toMatchObject({
          email: "replacement@example.test",
        });
        expect(f.owner.getSnapshot().result?.email).toBe(
          "replacement@example.test",
        );
      } else expect(f.owner.getSnapshot().result).toBeNull();
    } finally {
      f.cleanup();
    }
  },
);
