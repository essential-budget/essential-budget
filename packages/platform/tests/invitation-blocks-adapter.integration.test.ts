import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import {
  blockAdapter,
  blockFixture,
  blockId,
  blockRequest,
} from "./invitation-blocks-fixture.js";

afterEach(() => vi.useRealTimers());
it("dispatches an empty request and returns detached validated private invitation blocks", async () => {
  const raw = blockFixture(),
    f = blockAdapter(async () => raw);
  try {
    const result = await f.data.readInvitationBlocks(f.context, blockRequest);
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.blocks[0]).not.toBe(raw.blocks[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "invitation-blocks.read",
      context: f.context,
      request: blockRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("rejects malformed and identity-bearing requests before transport", async () => {
  const f = blockAdapter(async () => blockFixture());
  try {
    for (const request of [
      null,
      [],
      { budgetId: "invalid" },
      { ...blockRequest, userId: blockId(9) },
      { ...blockRequest, includeInvitations: true },
    ])
      await expect(
        f.data.readInvitationBlocks(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("rejects incomplete, private, duplicate, foreign-actor replies", async () => {
  let raw: unknown = blockFixture();
  const f = blockAdapter(async () => raw);
  try {
    for (const invalid of [
      null,
      {},
      { ...blockFixture(), token: "private" },
      { ...blockFixture(), blocks: null },
      {
        ...blockFixture(),
        blocks: [blockFixture().blocks[0], blockFixture().blocks[0]],
      },
      blockFixture(blockId(3)),
    ]) {
      raw = invalid;
      await expect(
        f.data.readInvitationBlocks(f.context, blockRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = blockFixture();
    await expect(
      f.data.readInvitationBlocks(f.context, blockRequest),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "preserves %s rather than an empty successful block list",
  async (code) => {
    const f = blockAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readInvitationBlocks(f.context, blockRequest),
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
      f = blockAdapter(async () => held.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readInvitationBlocks(f.context, blockRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else f.scope.select({ connectionId: blockId(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    held.resolve(blockFixture());
    f.scope.clear();
  },
);
it("bounds held reads and releases admission and timers before an explicit retry", async () => {
  vi.useFakeTimers();
  const held = deferredAuth<unknown>();
  let slow = true;
  const f = blockAdapter(async () => (slow ? held.promise : blockFixture()));
  try {
    const outcome = expect(
      f.data.readInvitationBlocks(f.context, blockRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readInvitationBlocks(f.context, blockRequest),
    ).resolves.toEqual(blockFixture());
    held.resolve(blockFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses local adapter dispatch before transport admission", async () => {
  const f = blockAdapter(async () => blockFixture(), "local");
  const admit = vi.spyOn(f.scope, "acquireData");
  try {
    await expect(
      f.data.readInvitationBlocks(f.context, blockRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = blockAdapter(async () => blockFixture(), mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => blockId(1)),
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
          operation: "invitation-blocks.read",
          context: f.context,
          request: blockRequest,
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
  const f = blockAdapter(async () => blockFixture());
  const origin = "https://" + "a".repeat(20) + ".supabase.co";
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: f.context.userId,
        session_id: blockId(101),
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
          : blockFixture(),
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
      data.readInvitationBlocks(f.context, blockRequest),
    ).resolves.toEqual(blockFixture());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_invitation_blocks_read",
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ request: blockRequest }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } finally {
    f.scope.clear();
  }
});

it("accepts an empty private block list as a successful authorized result", async () => {
  const raw = { ...blockFixture(), blocks: [] },
    f = blockAdapter(async () => raw);
  try {
    await expect(f.data.readInvitationBlocks(f.context, {})).resolves.toEqual(
      raw,
    );
  } finally {
    f.scope.clear();
  }
});
