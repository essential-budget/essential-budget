import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  memberLookupAdapter,
  memberLookupResult,
  memberLookupId as id,
  memberLookupRequest as request,
} from "./instance-member-lookup-fixture.js";

afterEach(() => vi.useRealTimers());
it("captures normalized request and identity before caller-owned values change", async () => {
  const held = deferredAuth<unknown>(),
    f = memberLookupAdapter(async () => held.promise);
  const context = { ...f.context },
    input = { email: " MEMBER2@EXAMPLE.TEST " };
  try {
    const pending = f.data.lookupInstanceMember(context, input);
    context.userId = id(9);
    context.instanceId = id(8);
    input.email = "changed@example.test";
    held.resolve(memberLookupResult());
    const result = await pending;
    expect(result).toEqual(memberLookupResult());
    expect(Object.isFrozen(result)).toBe(true);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "instance-member.lookup",
      context: f.context,
      request,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it.each([
  null,
  {},
  { email: "bad" },
  { ...request, userId: id(2) },
  { ...request, password: "synthetic secret" },
])("rejects malformed lookup before dispatch %#", async (input) => {
  const f = memberLookupAdapter(async () => memberLookupResult());
  try {
    await expect(
      f.data.lookupInstanceMember(f.context, input),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["not-found", "ambiguous"] as const)(
  "keeps authorized %s distinct from refusal",
  async (status) => {
    const raw = {
        actorId: id(1),
        instanceId: id(3),
        email: request.email,
        status,
      },
      f = memberLookupAdapter(async () => raw);
    try {
      const result = await f.data.lookupInstanceMember(f.context, request);
      expect(result).toEqual(raw);
      expect(result).not.toBe(raw);
      expect(Object.isFrozen(result)).toBe(true);
    } finally {
      f.scope.clear();
    }
  },
);
it.each([
  { actorId: id(9) },
  { instanceId: id(8) },
  { email: "different@example.test", status: "not-found", target: undefined },
  { password: "synthetic secret" },
  { target: null },
  { status: "denied" },
])("rejects foreign, malformed or private reply %#", async (patch) => {
  const raw =
    patch.status === "not-found"
      ? {
          actorId: id(1),
          instanceId: id(3),
          email: "different@example.test",
          status: "not-found",
        }
      : { ...memberLookupResult(), ...patch };
  const f = memberLookupAdapter(async () => raw);
  try {
    await expect(
      f.data.lookupInstanceMember(f.context, request),
    ).rejects.toMatchObject({ code: "retry_later" });
  } finally {
    f.scope.clear();
  }
});
it.each([
  "denied",
  "unauthenticated",
  "membership_required",
  "retry_later",
] as const)(
  "preserves %s without fabricating a missing account",
  async (code) => {
    const f = memberLookupAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.lookupInstanceMember(f.context, request),
      ).rejects.toMatchObject({ code });
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
    } finally {
      f.scope.clear();
    }
  },
);
it("sanitizes private transport errors and requires an explicit retry", async () => {
  let failed = true;
  const f = memberLookupAdapter(async () => {
    if (failed) throw new Error("synthetic private diagnostic");
    return memberLookupResult();
  });
  try {
    const result: unknown = await f.data
      .lookupInstanceMember(f.context, request)
      .catch((error: unknown) => error);
    expect(result).toMatchObject({ code: "retry_later" });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
    failed = false;
    await expect(
      f.data.lookupInstanceMember(f.context, request),
    ).resolves.toEqual(memberLookupResult());
  } finally {
    f.scope.clear();
  }
});
it.each(["caller", "session", "connection", "replacement"] as const)(
  "drops late selection after %s retirement",
  async (kind) => {
    const held = deferredAuth<unknown>(),
      f = memberLookupAdapter(async () => held.promise),
      caller = new AbortController();
    try {
      const outcome = expect(
        f.data.lookupInstanceMember(f.context, request, {
          signal: caller.signal,
        }),
      ).rejects.toMatchObject({ code: "cancelled" });
      if (kind === "caller") caller.abort();
      else if (kind === "session") f.scope.clear();
      else if (kind === "connection")
        f.scope.select({ connectionId: id(7), mode: "hosted" });
      else
        expect(() =>
          f.scope.bind(f.connection, {
            ...readyBootstrap(),
            user: { id: id(9), email: null },
          }),
        ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
      await outcome;
      expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
      held.resolve(memberLookupResult());
    } finally {
      f.scope.clear();
    }
  },
);
it("bounds a held read and releases resources before explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = memberLookupAdapter(async () =>
    slow ? held.promise : memberLookupResult(),
  );
  try {
    const outcome = expect(
      f.data.lookupInstanceMember(f.context, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
    slow = false;
    await expect(
      f.data.lookupInstanceMember(f.context, request),
    ).resolves.toEqual(memberLookupResult());
    held.resolve(memberLookupResult());
  } finally {
    f.scope.clear();
  }
});
it("refuses local execution before transport admission", async () => {
  const f = memberLookupAdapter(async () => memberLookupResult(), "local");
  try {
    await expect(
      f.data.lookupInstanceMember(f.context, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s before credentials or IPC",
  async (mode) => {
    const f = memberLookupAdapter(async () => memberLookupResult(), mode),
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
          operation: "instance-member.lookup",
          context: f.context,
          request,
          signal: new AbortController().signal,
          dispatched,
        }),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      for (const port of [invoke, credentials, callId, dispatched])
        expect(port).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
it("uses authenticated hosted HTTP with an exact normalized RPC body", async () => {
  const f = memberLookupAdapter(async () => memberLookupResult()),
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
          : memberLookupResult(),
      ),
      {
        headers: { "content-type": "application/json" },
      },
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
      data.lookupInstanceMember(f.context, { email: " MEMBER2@EXAMPLE.TEST " }),
    ).resolves.toEqual(memberLookupResult());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_instance_member_lookup",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});
