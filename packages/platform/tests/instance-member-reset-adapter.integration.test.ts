import { afterEach, expect, it, vi } from "vitest";
import {
  resetIssue as command,
  resetIssueReceipt as receipt,
} from "./instance-member-reset-fixture.js";
import {
  memberLookupAdapter as adapter,
  memberLookupId as id,
} from "./instance-member-lookup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { platformError } from "@essential-budget/core/errors";
import { createDataAdapter } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";

afterEach(() => vi.useRealTimers());
const operations = ["issue", "read"] as const;
function method(
  data: ReturnType<typeof adapter>["data"],
  kind: (typeof operations)[number],
) {
  return kind === "issue"
    ? data.issueInstanceMemberReset
    : data.readInstanceMemberResetIssue;
}
it.each(operations)(
  "binds exact detached %s intent and matching original receipts",
  async (kind) => {
    const held = deferredAuth<unknown>(),
      f = adapter(async () => held.promise);
    const input = { ...command, target: { ...command.target } },
      context = { ...f.context };
    try {
      const pending = method(f.data, kind)(context, input);
      input.target.email = "changed@example.test";
      input.tokenDigest = "cd".repeat(32);
      context.instanceId = id(9);
      held.resolve(receipt);
      const result = await pending;
      expect(result).toEqual(receipt);
      expect(result).not.toBe(receipt);
      expect(Object.isFrozen(result?.target)).toBe(true);
      expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
        operation: `instance-member-reset-issue.${kind === "issue" ? "mutate" : "read"}`,
        request: command,
        context: f.context,
      });
      expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    } finally {
      f.scope.clear();
    }
  },
);
it.each(operations)(
  "rejects malformed or secret-bearing %s intent before effects",
  async (kind) => {
    const f = adapter(async () => receipt);
    try {
      for (const input of [
        null,
        {},
        { ...command, token: "private" },
        { ...command, password: "private" },
        { ...command, actorId: id(9) },
        { ...command, instanceId: id(9) },
        { ...command, expiresAt: receipt.expiresAt },
        { ...command, tokenDigest: "bad" },
        { ...command, requestId: "bad" },
        { ...command, target: { ...command.target, userVersion: 0 } },
        {
          ...command,
          target: {
            ...command.target,
            membershipVersion: Number.MAX_SAFE_INTEGER + 1,
          },
        },
      ]) {
        const result: unknown = Reflect.apply(method(f.data, kind), undefined, [
          f.context,
          input,
        ]);
        await expect(result).rejects.toMatchObject({ code: "invalid_input" });
      }
      expect(f.transport.execute).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
it.each(operations)(
  "refuses malformed or mismatched %s results without confirming them",
  async (kind) => {
    let output: unknown;
    const f = adapter(async (call) => {
      call.dispatched();
      return output;
    });
    try {
      for (const invalid of [
        {},
        { ...receipt, token: "private" },
        { ...receipt, tokenDigest: command.tokenDigest },
        { ...receipt, requestId: id(4999) },
        { ...receipt, actorId: id(8) },
        { ...receipt, instanceId: id(9) },
        { ...receipt, scopeRevision: 0 },
        { ...receipt, expiresAt: "2026-11-16T12:31:00.000Z" },
        ...[
          { userId: id(5) },
          { email: "other@example.test" },
          { userVersion: 3 },
          { membershipVersion: 2 },
        ].map((target) => ({
          ...receipt,
          target: { ...receipt.target, ...target },
        })),
      ]) {
        output = invalid;
        await expect(
          method(f.data, kind)(f.context, command),
        ).rejects.toMatchObject({
          code: kind === "issue" ? "transport_outcome_unknown" : "retry_later",
        });
      }
    } finally {
      f.scope.clear();
    }
  },
);
it("keeps absent recovery separate from a failed issuance and never dispatches another write", async () => {
  const f = adapter(async (call) => {
    call.dispatched();
    return null;
  });
  try {
    await expect(
      f.data.issueInstanceMemberReset(f.context, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: command.requestId,
    });
    await expect(
      f.data.readInstanceMemberResetIssue(f.context, command),
    ).resolves.toBeNull();
    expect(
      f.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual([
      "instance-member-reset-issue.mutate",
      "instance-member-reset-issue.read",
    ]);
  } finally {
    f.scope.clear();
  }
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "version_conflict",
  "duplicate_request_mismatch",
] as const)("preserves database %s for both operations", async (code) => {
  const f = adapter(async (call) => {
    call.dispatched();
    throw platformError(code);
  });
  try {
    for (const kind of operations)
      await expect(
        method(f.data, kind)(f.context, command),
      ).rejects.toMatchObject({ code });
  } finally {
    f.scope.clear();
  }
});
it.each(operations)(
  "cancels %s before dispatch and cleans up without uncertainty",
  async (kind) => {
    const f = adapter(async () => receipt),
      caller = new AbortController();
    caller.abort();
    try {
      await expect(
        method(f.data, kind)(f.context, command, { signal: caller.signal }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(f.transport.execute).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
it.each(
  operations.flatMap((kind) =>
    ["caller", "session", "connection"].map((retirement) => ({
      kind,
      retirement,
    })),
  ),
)(
  "withdraws late $kind results after $retirement retirement",
  async ({ kind, retirement }) => {
    const held = deferredAuth<unknown>(),
      caller = new AbortController();
    const f = adapter(async (call) => {
      call.dispatched();
      return held.promise;
    });
    const pending = expect(
      method(f.data, kind)(f.context, command, { signal: caller.signal }),
    ).rejects.toMatchObject({
      code: kind === "issue" ? "transport_outcome_unknown" : "cancelled",
    });
    if (retirement === "caller") caller.abort();
    else if (retirement === "session") f.scope.clear();
    else f.scope.select({ connectionId: id(9), mode: "hosted" });
    await pending;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(receipt);
    f.scope.clear();
  },
);
it.each(operations)(
  "bounds %s waiting without automatic redispatch",
  async (kind) => {
    vi.useFakeTimers();
    const held = deferredAuth<unknown>();
    const f = adapter(async (call) => {
      call.dispatched();
      return held.promise;
    });
    try {
      const pending = expect(
        method(f.data, kind)(f.context, command),
      ).rejects.toMatchObject({
        code: kind === "issue" ? "transport_outcome_unknown" : "retry_later",
      });
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      held.resolve(receipt);
    } finally {
      f.scope.clear();
    }
  },
);
it.each(operations)("refuses local %s before transport", async (kind) => {
  const f = adapter(async () => receipt, "local");
  try {
    await expect(
      method(f.data, kind)(f.context, command),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s operations before credentials or IPC",
  async (mode) => {
    const f = adapter(async () => receipt, mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(),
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
      for (const operation of [
        "instance-member-reset-issue.mutate",
        "instance-member-reset-issue.read",
      ] as const)
        await expect(
          transport.execute({
            operation,
            request: command,
            context: f.context,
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
it("uses authenticated distinct hosted RPCs with exact digest-only bodies", async () => {
  const f = adapter(async () => receipt),
    origin = "https://" + "a".repeat(20) + ".supabase.co";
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
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${token}` });
    const response = new Response(
      JSON.stringify(
        url.endsWith("fn_session_bootstrap") ? readyBootstrap() : receipt,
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
      data.issueInstanceMemberReset(f.context, command),
    ).resolves.toEqual(receipt);
    await expect(
      data.readInstanceMemberResetIssue(f.context, command),
    ).resolves.toEqual(receipt);
    expect(fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([
      origin + "/rest/v1/rpc/fn_instance_member_reset_issue",
      origin + "/rest/v1/rpc/fn_instance_member_reset_issue_read",
    ]);
    for (const [, init] of fetch.mock.calls.slice(1))
      expect(init).toMatchObject({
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
