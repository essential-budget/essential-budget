import { afterEach, expect, it, vi } from "vitest";
import type { NotificationInboxPage } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  notificationAdapter,
  notificationFixture,
  notificationId,
  notificationRequest,
  notificationStamp,
} from "./notification-inbox-fixture.js";

afterEach(() => vi.useRealTimers());
it("captures the original actor, cursor and revision before caller-owned objects change", async () => {
  const held = deferredAuth<unknown>(),
    f = notificationAdapter(async () => held.promise);
  const cursor = { id: notificationId(500), createdAt: notificationStamp };
  const request = { after: { ...cursor }, expectedScopeRevision: 17 };
  const context = { ...f.context };
  try {
    const pending = f.data.readNotificationInbox(context, request);
    request.after.id = notificationId(999);
    request.expectedScopeRevision = 18;
    context.userId = notificationId(2);
    const page = { ...notificationFixture(), after: cursor, totalCount: 2 };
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
  const cursor = { id: notificationId(500), createdAt: notificationStamp };
  const request = { after: cursor, expectedScopeRevision: 17 };
  const page = { ...notificationFixture(), after: cursor, totalCount: 2 };
  let raw: NotificationInboxPage = page;
  const f = notificationAdapter(async () => raw);
  try {
    for (const patch of [
      { after: null },
      { after: { ...cursor, id: notificationId(499) } },
      { after: { ...cursor, createdAt: "2026-11-16T00:00:00.000Z" } },
      { scopeRevision: 18 },
    ]) {
      raw = { ...page, ...patch };
      await expect(
        f.data.readNotificationInbox(f.context, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = page;
    await expect(
      f.data.readNotificationInbox(f.context, request),
    ).resolves.toEqual(page);
  } finally {
    f.scope.clear();
  }
});
it("sanitizes unknown transport failures and permits a fresh explicit retry", async () => {
  let failed = true;
  const f = notificationAdapter(async () => {
    if (failed) throw new Error("Synthetic private diagnostic");
    return notificationFixture();
  });
  try {
    const error: unknown = await f.data
      .readNotificationInbox(f.context, notificationRequest)
      .catch((value: unknown) => value);
    expect(error).toMatchObject({ code: "retry_later" });
    expect(JSON.stringify(error)).not.toContain("private diagnostic");
    failed = false;
    await expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
    ).resolves.toEqual(notificationFixture());
  } finally {
    f.scope.clear();
  }
});
it("dispatches a cursor request and returns detached validated notification history", async () => {
  const raw = notificationFixture(),
    f = notificationAdapter(async () => raw);
  try {
    const result = await f.data.readNotificationInbox(
      f.context,
      notificationRequest,
    );
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.items[0]).not.toBe(raw.items[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "notifications.read",
      context: f.context,
      request: notificationRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects malformed and identity-bearing requests before transport", async () => {
  const f = notificationAdapter(async () => notificationFixture());
  try {
    for (const request of [
      null,
      [],
      {},
      { budgetId: "invalid" },
      { ...notificationRequest, userId: notificationId(9) },
      { ...notificationRequest, includeInvitations: true },
      { ...notificationRequest, expectedScopeRevision: -1 },
      {
        after: {
          id: notificationId(500),
          createdAt: "2026-11-15T00:00:00.000Z",
        },
        expectedScopeRevision: null,
      },
    ])
      await expect(
        f.data.readNotificationInbox(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("rejects incomplete, private, duplicate, foreign-actor replies", async () => {
  let raw: unknown = notificationFixture();
  const f = notificationAdapter(async () => raw);
  try {
    for (const invalid of [
      null,
      {},
      { ...notificationFixture(), token: "private" },
      { ...notificationFixture(), items: null },
      {
        ...notificationFixture(),
        items: [notificationFixture().items[0], notificationFixture().items[0]],
      },
      notificationFixture(notificationId(2)),
    ]) {
      raw = invalid;
      await expect(
        f.data.readNotificationInbox(f.context, notificationRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = notificationFixture();
    await expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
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
  "preserves %s rather than an empty successful inbox",
  async (code) => {
    const f = notificationAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readNotificationInbox(f.context, notificationRequest),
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
      f = notificationAdapter(async () => held.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readNotificationInbox(f.context, notificationRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else if (kind === "replacement")
      expect(() =>
        f.scope.bind(f.connection, {
          ...readyBootstrap(),
          user: { id: notificationId(2), email: null },
        }),
      ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
    else f.scope.select({ connectionId: notificationId(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(notificationFixture());
    f.scope.clear();
  },
);
it("bounds held reads and releases admission and timers before an explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = notificationAdapter(async () =>
    slow ? held.promise : notificationFixture(),
  );
  try {
    const outcome = expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
    ).resolves.toEqual(notificationFixture());
    held.resolve(notificationFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter dispatch before transport admission", async () => {
  const f = notificationAdapter(async () => notificationFixture(), "local");
  try {
    await expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = notificationAdapter(async () => notificationFixture(), mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => notificationId(1)),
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
          operation: "notifications.read",
          context: f.context,
          request: notificationRequest,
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
  const f = notificationAdapter(async () => notificationFixture());
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: notificationId(101),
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
          : notificationFixture(),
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
      data.readNotificationInbox(f.context, notificationRequest),
    ).resolves.toEqual(notificationFixture());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_notifications_read",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: notificationRequest }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});

it("accepts an empty recipient inbox as a successful authorized result", async () => {
  const raw = {
      ...notificationFixture(),
      items: [],
      totalCount: 0,
      unreadCount: 0,
    },
    f = notificationAdapter(async () => raw);
  try {
    await expect(
      f.data.readNotificationInbox(f.context, notificationRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
