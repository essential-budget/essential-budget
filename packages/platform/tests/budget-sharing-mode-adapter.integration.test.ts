import { afterEach, expect, it, vi } from "vitest";
import type { BudgetSharingModeCommand } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { memberAdapter, memberId as id } from "./budget-members-fixture.js";

const command = {
  command: "budget-sharing-mode.set",
  requestId: id(4700),
  budgetId: id(20),
  mode: "personal",
  expectedVersion: 5,
  expectedScopeRevision: 7,
} satisfies BudgetSharingModeCommand;
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  mode: "personal",
  actorId: id(1),
  previousMode: "shared",
  budgetVersion: 6,
  removedMembers: 2,
  cancelledInvitations: 4,
  committedAt: "2026-01-02T03:04:05.678Z",
  scopeRevision: 8,
};

afterEach(() => vi.useRealTimers());
it("confirms only detached exact committed receipts through the shared mutation boundary", async () => {
  const f = memberAdapter(async () => receipt);
  try {
    const result = await f.data.setBudgetSharingMode(f.context, command);
    expect(result).toEqual(receipt);
    expect(result).not.toBe(receipt);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "budget-sharing-mode.mutate",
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
      { ...command, expectedVersion: 0 },
      { ...command, expectedScopeRevision: -1 },
      { ...command, removedMembers: 0 },
      { ...command, actorId: id(2) },
    ])
      await expect(
        f.data.setBudgetSharingMode(f.context, invalid),
      ).rejects.toMatchObject({ code: "invalid_input" });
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
      { ...receipt, email: "private@example.invalid" },
      { ...receipt, requestId: id(1001) },
      { ...receipt, budgetId: id(21) },
      { ...receipt, actorId: id(3) },
      { ...receipt, mode: "shared" },
      { ...receipt, scopeRevision: 7 },
      { ...receipt, removedMembers: -1 },
      {
        ...receipt,
        previousMode: "personal",
        removedMembers: 0,
        cancelledInvitations: 0,
      },
      { ...receipt, budgetVersion: 7 },
      { ...receipt, token: "private" },
    ]) {
      raw = invalid;
      await expect(
        f.data.setBudgetSharingMode(f.context, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: command.requestId,
      });
    }
    raw = receipt;
    await expect(
      f.data.setBudgetSharingMode(f.context, command),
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
      f.data.setBudgetSharingMode(f.context, command),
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
      f.data.setBudgetSharingMode(f.context, command, {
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
      f.data.setBudgetSharingMode(f.context, command),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      f.data.setBudgetSharingMode(f.context, command),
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
      f.data.setBudgetSharingMode(f.context, command),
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
          operation: "budget-sharing-mode.mutate",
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
      data.setBudgetSharingMode(f.context, command),
    ).resolves.toEqual(receipt);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_budget_sharing_mode_set",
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

it("confirms a true no-op only with unchanged entity version and an advanced scope", async () => {
  const unchanged = {
    ...receipt,
    previousMode: "personal",
    budgetVersion: 5,
    removedMembers: 0,
    cancelledInvitations: 0,
  };
  const f = memberAdapter(async () => unchanged);
  try {
    await expect(
      f.data.setBudgetSharingMode(f.context, command),
    ).resolves.toEqual(unchanged);
  } finally {
    f.scope.clear();
  }
});
it.each([false, true])(
  "preserves dispatch uncertainty when a transport throws, dispatched=%s",
  async (dispatched) => {
    const f = memberAdapter(async (call) => {
      if (dispatched) call.dispatched();
      throw new Error("Synthetic connection failure");
    });
    try {
      await expect(
        f.data.setBudgetSharingMode(f.context, command),
      ).rejects.toMatchObject({
        code: dispatched ? "transport_outcome_unknown" : "retry_later",
        requestId: command.requestId,
      });
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
    } finally {
      f.scope.clear();
    }
  },
);
