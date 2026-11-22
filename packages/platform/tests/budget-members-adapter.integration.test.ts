import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  memberAdapter,
  memberFixture,
  memberId,
  memberRequest,
} from "./budget-members-fixture.js";

afterEach(() => vi.useRealTimers());
it("dispatches only the budget ID and returns detached validated accepted members", async () => {
  const raw = memberFixture(),
    f = memberAdapter(async () => raw);
  try {
    const result = await f.data.readBudgetMembers(f.context, memberRequest);
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.members[0]).not.toBe(raw.members[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "budget-members.read",
      context: f.context,
      request: memberRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects malformed and identity-bearing requests before transport", async () => {
  const f = memberAdapter(async () => memberFixture());
  try {
    for (const request of [
      null,
      {},
      { budgetId: "invalid" },
      { ...memberRequest, userId: memberId(9) },
      { ...memberRequest, includeInvitations: true },
    ])
      await expect(
        f.data.readBudgetMembers(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("rejects incomplete, private, duplicate, foreign-budget and foreign-actor replies", async () => {
  let raw: unknown = memberFixture();
  const f = memberAdapter(async () => raw);
  try {
    for (const invalid of [
      null,
      {},
      { ...memberFixture(), token: "private" },
      { ...memberFixture(), members: [] },
      {
        ...memberFixture(),
        members: [memberFixture().members[0], memberFixture().members[0]],
      },
      memberFixture(memberId(1), memberId(21)),
      memberFixture(memberId(2)),
    ]) {
      raw = invalid;
      await expect(
        f.data.readBudgetMembers(f.context, memberRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = memberFixture();
    await expect(
      f.data.readBudgetMembers(f.context, memberRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "preserves %s rather than an empty successful roster",
  async (code) => {
    const f = memberAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readBudgetMembers(f.context, memberRequest),
      ).rejects.toMatchObject({ code });
    } finally {
      f.scope.clear();
    }
  },
);
it.each(["caller", "session", "connection"] as const)(
  "rejects late replies after %s retirement",
  async (kind) => {
    const held = deferredAuth<unknown>(),
      f = memberAdapter(async () => held.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readBudgetMembers(f.context, memberRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else f.scope.select({ connectionId: memberId(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(memberFixture());
    f.scope.clear();
  },
);
it("bounds held reads and releases admission and timers before an explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = memberAdapter(async () => (slow ? held.promise : memberFixture()));
  try {
    const outcome = expect(
      f.data.readBudgetMembers(f.context, memberRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readBudgetMembers(f.context, memberRequest),
    ).resolves.toEqual(memberFixture());
    held.resolve(memberFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter dispatch before transport admission", async () => {
  const f = memberAdapter(async () => memberFixture(), "local");
  try {
    await expect(
      f.data.readBudgetMembers(f.context, memberRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = memberAdapter(async () => memberFixture(), mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => memberId(1)),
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
          operation: "budget-members.read",
          context: f.context,
          request: memberRequest,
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
  const f = memberAdapter(async () => memberFixture());
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: memberId(101),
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
          : memberFixture(),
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
      data.readBudgetMembers(f.context, memberRequest),
    ).resolves.toEqual(memberFixture());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_budget_members_read",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: memberRequest }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});
