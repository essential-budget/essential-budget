import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  memberAdapter as invitationAdapter,
  memberId as invitationId,
  memberRequest as invitationRequest,
} from "./budget-members-fixture.js";
import { sharingInvitationsFixture as invitationFixture } from "./budget-sharing-invitations-fixture.js";

afterEach(() => vi.useRealTimers());
it("dispatches the requested budget and returns detached validated sharing invitations", async () => {
  const raw = invitationFixture(),
    f = invitationAdapter(async () => raw);
  try {
    const result = await f.data.readBudgetSharingInvitations(
      f.context,
      invitationRequest,
    );
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.invitations[0]).not.toBe(raw.invitations[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "budget-sharing-invitations.read",
      context: f.context,
      request: invitationRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects malformed and identity-bearing requests before transport", async () => {
  const f = invitationAdapter(async () => invitationFixture());
  try {
    for (const request of [
      null,
      {},
      [],
      { budgetId: "invalid" },
      { ...invitationRequest, userId: invitationId(9) },
      { ...invitationRequest, includeInvitations: true },
    ])
      await expect(
        f.data.readBudgetSharingInvitations(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("rejects incomplete, private, duplicate, foreign-actor replies", async () => {
  let raw: unknown = invitationFixture();
  const f = invitationAdapter(async () => raw);
  try {
    for (const invalid of [
      null,
      {},
      { ...invitationFixture(), token: "private" },
      { ...invitationFixture(), invitations: null },
      {
        ...invitationFixture(),
        invitations: [
          invitationFixture().invitations[0],
          invitationFixture().invitations[0],
        ],
      },
      invitationFixture(invitationId(2)),
      invitationFixture(invitationId(1), invitationId(21)),
      { ...invitationFixture(), permission: "edit" },
    ]) {
      raw = invalid;
      await expect(
        f.data.readBudgetSharingInvitations(f.context, invitationRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = invitationFixture();
    await expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "preserves %s rather than an empty successful list",
  async (code) => {
    const f = invitationAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readBudgetSharingInvitations(f.context, invitationRequest),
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
      f = invitationAdapter(async () => held.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else f.scope.select({ connectionId: invitationId(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(invitationFixture());
    f.scope.clear();
  },
);
it("bounds held reads and releases admission and timers before an explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = invitationAdapter(async () =>
    slow ? held.promise : invitationFixture(),
  );
  try {
    const outcome = expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).resolves.toEqual(invitationFixture());
    held.resolve(invitationFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter dispatch before transport admission", async () => {
  const f = invitationAdapter(async () => invitationFixture(), "local");
  try {
    await expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = invitationAdapter(async () => invitationFixture(), mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => invitationId(1)),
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
          operation: "budget-sharing-invitations.read",
          context: f.context,
          request: invitationRequest,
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
  const f = invitationAdapter(async () => invitationFixture());
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: invitationId(101),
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
          : invitationFixture(),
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
      data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).resolves.toEqual(invitationFixture());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_budget_sharing_invitations_read",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: invitationRequest }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});

it("accepts an empty sharing list as a successful authorized result", async () => {
  const raw = { ...invitationFixture(), invitations: [] },
    f = invitationAdapter(async () => raw);
  try {
    await expect(
      f.data.readBudgetSharingInvitations(f.context, invitationRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
