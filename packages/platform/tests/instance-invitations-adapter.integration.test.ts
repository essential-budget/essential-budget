import { afterEach, expect, it, vi } from "vitest";
import type { InstanceInvitationsPage } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  instanceInvitationsAdapter,
  instanceInvitationsFixture,
  instanceInvitationsId,
  instanceInvitationsRequest,
  instanceInvitationsStamp,
} from "./instance-invitations-fixture.js";

afterEach(() => vi.useRealTimers());
it("captures the original actor, cursor and revision before caller-owned objects change", async () => {
  const held = deferredAuth<unknown>(),
    f = instanceInvitationsAdapter(async () => held.promise);
  const cursor = {
    id: instanceInvitationsId(500),
    createdAt: instanceInvitationsStamp,
  };
  const request = { after: { ...cursor }, expectedScopeRevision: 17 };
  const context = { ...f.context };
  try {
    const pending = f.data.readInstanceInvitations(context, request);
    request.after.id = instanceInvitationsId(999);
    request.expectedScopeRevision = 18;
    context.userId = instanceInvitationsId(2);
    context.instanceId = instanceInvitationsId(4);
    const page = {
      ...instanceInvitationsFixture(),
      after: cursor,
      totalCount: 2,
    };
    held.resolve(page);
    await expect(pending).resolves.toEqual(page);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      context: f.context,
      request: { after: cursor, expectedScopeRevision: 17 },
    });
  } finally {
    f.scope.clear();
  }
});
it("rejects structurally valid replies for a different cursor or personal revision", async () => {
  const cursor = {
    id: instanceInvitationsId(500),
    createdAt: instanceInvitationsStamp,
  };
  const request = { after: cursor, expectedScopeRevision: 17 };
  const page = {
    ...instanceInvitationsFixture(),
    after: cursor,
    totalCount: 2,
  };
  let raw: InstanceInvitationsPage = page;
  const f = instanceInvitationsAdapter(async () => raw);
  try {
    for (const patch of [
      { after: null },
      { after: { ...cursor, id: instanceInvitationsId(499) } },
      { after: { ...cursor, createdAt: "2026-11-16T00:00:00.000Z" } },
      { scopeRevision: 18 },
    ]) {
      raw = { ...page, ...patch };
      await expect(
        f.data.readInstanceInvitations(f.context, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = page;
    await expect(
      f.data.readInstanceInvitations(f.context, request),
    ).resolves.toEqual(page);
  } finally {
    f.scope.clear();
  }
});
it("sanitizes unknown transport failures and permits a fresh explicit retry", async () => {
  let failed = true;
  const f = instanceInvitationsAdapter(async () => {
    if (failed) throw new Error("Synthetic private diagnostic");
    return instanceInvitationsFixture();
  });
  try {
    const error: unknown = await f.data
      .readInstanceInvitations(f.context, instanceInvitationsRequest)
      .catch((value: unknown) => value);
    expect(error).toMatchObject({ code: "retry_later" });
    expect(JSON.stringify(error)).not.toContain("private diagnostic");
    failed = false;
    await expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).resolves.toEqual(instanceInvitationsFixture());
  } finally {
    f.scope.clear();
  }
});
it("dispatches a cursor request and returns detached validated invitation lifecycle", async () => {
  const raw = instanceInvitationsFixture(),
    f = instanceInvitationsAdapter(async () => raw);
  try {
    const result = await f.data.readInstanceInvitations(
      f.context,
      instanceInvitationsRequest,
    );
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.items[0]).not.toBe(raw.items[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "instance-invitations.read",
      context: f.context,
      request: instanceInvitationsRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects malformed and identity-bearing requests before transport", async () => {
  const f = instanceInvitationsAdapter(async () =>
    instanceInvitationsFixture(),
  );
  try {
    for (const request of [
      null,
      [],
      {},
      { budgetId: "invalid" },
      { ...instanceInvitationsRequest, userId: instanceInvitationsId(9) },
      { ...instanceInvitationsRequest, includeTokens: true },
      { ...instanceInvitationsRequest, expectedScopeRevision: -1 },
      {
        after: {
          id: instanceInvitationsId(500),
          createdAt: "2026-11-15T00:00:00.000Z",
        },
        expectedScopeRevision: null,
      },
    ])
      await expect(
        f.data.readInstanceInvitations(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("rejects incomplete, private, duplicate, foreign-actor or foreign-instance replies", async () => {
  let raw: unknown = instanceInvitationsFixture();
  const f = instanceInvitationsAdapter(async () => raw);
  try {
    for (const invalid of [
      null,
      {},
      { ...instanceInvitationsFixture(), token: "private" },
      { ...instanceInvitationsFixture(), items: null },
      {
        ...instanceInvitationsFixture(),
        items: [
          instanceInvitationsFixture().items[0],
          instanceInvitationsFixture().items[0],
        ],
      },
      instanceInvitationsFixture(instanceInvitationsId(2)),
      { ...instanceInvitationsFixture(), instanceId: instanceInvitationsId(4) },
    ]) {
      raw = invalid;
      await expect(
        f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = instanceInvitationsFixture();
    await expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "version_conflict",
  "capability_unavailable",
] as const)(
  "preserves %s rather than an empty successful invitations",
  async (code) => {
    const f = instanceInvitationsAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
      ).rejects.toMatchObject({ code });
    } finally {
      f.scope.clear();
    }
  },
);
it.each(["caller", "session", "connection", "replacement"] as const)(
  "rejects late replies after %s retirement",
  async (kind) => {
    const held = deferredAuth<unknown>(),
      f = instanceInvitationsAdapter(async () => held.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else if (kind === "replacement")
      expect(() =>
        f.scope.bind(f.connection, {
          ...readyBootstrap(),
          user: { id: instanceInvitationsId(2), email: null },
        }),
      ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
    else
      f.scope.select({
        connectionId: instanceInvitationsId(2),
        mode: "hosted",
      });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(instanceInvitationsFixture());
    f.scope.clear();
  },
);
it("bounds held reads and releases admission and timers before an explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = instanceInvitationsAdapter(async () =>
    slow ? held.promise : instanceInvitationsFixture(),
  );
  try {
    const outcome = expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).resolves.toEqual(instanceInvitationsFixture());
    held.resolve(instanceInvitationsFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter dispatch before transport admission", async () => {
  const f = instanceInvitationsAdapter(
    async () => instanceInvitationsFixture(),
    "local",
  );
  try {
    await expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = instanceInvitationsAdapter(
        async () => instanceInvitationsFixture(),
        mode,
      ),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => instanceInvitationsId(1)),
      dispatched = vi.fn();
    const transport =
      mode === "local"
        ? createNativeDataTransport({ invoke, callId })
        : createNativeHostedDataTransport(
            {
              projectReference: "a".repeat(20),
              publishableKey: "sb_publishable_" + "p".repeat(32),
              userId: f.context.userId,
            },
            { invoke, credentials, callId },
          );
    try {
      await expect(
        transport.execute({
          operation: "instance-invitations.read",
          context: f.context,
          request: instanceInvitationsRequest,
          signal: new AbortController().signal,
          dispatched,
        }),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      expect(invoke).not.toHaveBeenCalled();
      expect(credentials).not.toHaveBeenCalled();
      expect(callId).not.toHaveBeenCalled();
      expect(dispatched).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
it("uses the existing authenticated hosted transport with the exact RPC body", async () => {
  const f = instanceInvitationsAdapter(async () =>
    instanceInvitationsFixture(),
  );
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: instanceInvitationsId(101),
        role: "authenticated",
        iss: origin + "/auth/v1",
        aud: "authenticated",
      }),
    ).toString("base64url") +
    ".synthetic";
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.headers).toEqual({
      apikey: "sb_publishable_" + "p".repeat(32),
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    const response = new Response(
      JSON.stringify(
        url.endsWith("/fn_session_bootstrap")
          ? readyBootstrap()
          : instanceInvitationsFixture(),
      ),
      { headers: { "content-type": "application/json" } },
    );
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  const transport = createHostedDataTransport(
    {
      projectReference: "a".repeat(20),
      publishableKey: "sb_publishable_" + "p".repeat(32),
      userId: f.context.userId,
    },
    {
      credentials: async () => ({
        userId: f.context.userId,
        accessToken: token,
      }),
      fetch,
    },
  );
  const data = createDataAdapter({
    connection: f.connection,
    scope: f.scope,
    transport,
  });
  try {
    await data.bootstrap(f.connection);
    await expect(
      data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).resolves.toEqual(instanceInvitationsFixture());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_instance_invitations_read",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: instanceInvitationsRequest }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});

it("accepts an empty administrator invitations as a successful authorized result", async () => {
  const raw = {
      ...instanceInvitationsFixture(),
      items: [],
      totalCount: 0,
    },
    f = instanceInvitationsAdapter(async () => raw);
  try {
    await expect(
      f.data.readInstanceInvitations(f.context, instanceInvitationsRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
