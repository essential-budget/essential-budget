import { afterEach, expect, it, vi } from "vitest";
import {
  instanceIssueCommand as command,
  instanceRevokeCommand as revoke,
  instanceIssueReceipt as receipt,
  instanceRevokeReceipt as revoked,
} from "./instance-invitation-fixture.js";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { memberAdapter, memberId as id } from "./budget-members-fixture.js";

afterEach(() => vi.useRealTimers());
it("confirms only detached exact committed receipts through the shared mutation boundary", async () => {
  const f = memberAdapter(async () => receipt);
  try {
    const result = await f.data.mutateInstanceInvitation(f.context, command);
    expect(result).toEqual(receipt);
    expect(result).not.toBe(receipt);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "instance-invitation.mutate",
      request: command,
      context: f.context,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects unsafe and identity-bearing commands before dispatch", async () => {
  const f = memberAdapter(async () => receipt);
  try {
    for (const invalid of [
      { ...command, requestId: "invalid" },
      { ...command, tokenDigest: "invalid" },
      { ...command, actorId: id(2) },
      { ...command, instanceId: id(3) },
      { ...command, role: "administrator" },
      { ...command, token: "synthetic-private" },
      { ...revoke, expectedVersion: 0 },
      { ...revoke, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      // Exercise runtime validation without weakening the typed application method.
      const result: unknown = Reflect.apply(
        f.data.mutateInstanceInvitation,
        undefined,
        [f.context, invalid],
      );
      await expect(result).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("keeps malformed, private and mismatched replies uncertain instead of confirming another action", async () => {
  let raw: unknown;
  const f = memberAdapter(async (call) => {
    call.dispatched();
    return raw;
  });
  try {
    for (const invalid of [
      null,
      {},
      { ...receipt, token: "synthetic-private" },
      { ...receipt, requestId: id(1009) },
      { ...receipt, actorId: id(3) },
      { ...receipt, instanceId: id(4) },
      { ...receipt, role: "administrator" },
      { ...receipt, scopeRevision: 0 },
      { ...receipt, invitationVersion: 2 },
      { ...receipt, expiresAt: "2026-11-23T12:00:00.000Z" },
      { ...revoked, requestId: command.requestId },
    ]) {
      raw = invalid;
      await expect(
        f.data.mutateInstanceInvitation(f.context, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: command.requestId,
      });
    }
    raw = receipt;
    await expect(
      f.data.mutateInstanceInvitation(f.context, command),
    ).resolves.toEqual(receipt);
  } finally {
    f.scope.clear();
  }
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "version_conflict",
] as const)("preserves confirmed database %s", async (code) => {
  const f = memberAdapter(async (call) => {
    call.dispatched();
    throw platformError(code);
  });
  try {
    await expect(
      f.data.mutateInstanceInvitation(f.context, command),
    ).rejects.toMatchObject({ code, requestId: command.requestId });
  } finally {
    f.scope.clear();
  }
});
it.each(["caller", "session", "connection"] as const)(
  "does not apply a late committed reply after %s retirement",
  async (kind) => {
    const held = deferredAuth<unknown>(),
      caller = new AbortController();
    const f = memberAdapter(async (call) => {
      call.dispatched();
      return held.promise;
    });
    const outcome = expect(
      f.data.mutateInstanceInvitation(f.context, command, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else f.scope.select({ connectionId: id(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(receipt);
    f.scope.clear();
  },
);
it("times out an uncertain dispatched action and permits only an explicit exact retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = memberAdapter(async (call) => {
    call.dispatched();
    return slow ? held.promise : receipt;
  });
  try {
    const outcome = expect(
      f.data.mutateInstanceInvitation(f.context, command),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      f.data.mutateInstanceInvitation(f.context, command),
    ).resolves.toEqual(receipt);
    expect(f.transport.execute.mock.calls[1]![0].request).toEqual(command);
    held.resolve(receipt);
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter commands before dispatch", async () => {
  const f = memberAdapter(async () => receipt, "local");
  try {
    await expect(
      f.data.mutateInstanceInvitation(f.context, command),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s commands before credentials or IPC",
  async (mode) => {
    const f = memberAdapter(async () => receipt, mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => id(1)),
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
          operation: "instance-invitation.mutate",
          context: f.context,
          request: command,
          signal: new AbortController().signal,
          dispatched,
        }),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      for (const spy of [invoke, credentials, callId, dispatched])
        expect(spy).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
it("uses the existing authenticated hosted transport with the exact RPC body", async () => {
  const f = memberAdapter(async () => receipt);
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: id(101),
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
        url.endsWith("/fn_session_bootstrap") ? readyBootstrap() : receipt,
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
      data.mutateInstanceInvitation(f.context, command),
    ).resolves.toEqual(receipt);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_instance_invitation_mutate",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: command }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});

it("binds original context and digest before caller-owned objects change", async () => {
  const held = deferredAuth<unknown>(),
    f = memberAdapter(async () => held.promise);
  const input = structuredClone(command),
    context = { ...f.context };
  try {
    const pending = f.data.mutateInstanceInvitation(context, input);
    input.tokenDigest = "ef".repeat(32);
    input.requestId = id(599);
    context.instanceId = id(9);
    context.userId = id(3);
    held.resolve(receipt);
    await expect(pending).resolves.toEqual(receipt);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      request: command,
      context: f.context,
    });
  } finally {
    f.scope.clear();
  }
});
it("does not turn a pre-dispatch cancellation into uncertain intent", async () => {
  const f = memberAdapter(async () => receipt),
    controller = new AbortController();
  controller.abort();
  try {
    await expect(
      f.data.mutateInstanceInvitation(f.context, command, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});

it("confirms revocation only for the original invitation and exact version increment", async () => {
  let output: unknown = revoked;
  const f = memberAdapter(async (call) => {
    call.dispatched();
    return output;
  });
  try {
    await expect(
      f.data.mutateInstanceInvitation(f.context, revoke),
    ).resolves.toEqual(revoked);
    for (const value of [
      { ...revoked, invitationId: id(901) },
      { ...revoked, invitationVersion: 3 },
      { ...revoked, actorId: id(8) },
      { ...revoked, instanceId: id(9) },
      { ...receipt, requestId: revoke.requestId },
    ]) {
      output = value;
      await expect(
        f.data.mutateInstanceInvitation(f.context, revoke),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: revoke.requestId,
      });
    }
  } finally {
    f.scope.clear();
  }
});
