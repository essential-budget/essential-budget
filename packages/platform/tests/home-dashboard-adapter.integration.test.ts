import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  homeAdapter,
  homeFixture,
  homeId,
  homeRequest,
} from "./home-dashboard-fixture.js";

afterEach(() => vi.useRealTimers());
it("dispatches only a recent window and returns detached validated Home data", async () => {
  const raw = homeFixture(),
    f = homeAdapter(async () => raw);
  try {
    const result = await f.data.readHomeDashboard(f.context, homeRequest);
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(result.recentReceipts[0]).not.toBe(raw.recentReceipts[0]);
    expect(f.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "home-dashboard.read",
      context: f.context,
      request: homeRequest,
    });
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    f.scope.clear();
  }
});
it("refuses malformed and identity-bearing requests before dispatch", async () => {
  const f = homeAdapter(async () => homeFixture());
  try {
    for (const request of [
      null,
      {},
      { recentLimit: 0 },
      { recentLimit: 51 },
      { recentLimit: "10" },
      { ...homeRequest, userId: homeId(3) },
    ])
      await expect(
        f.data.readHomeDashboard(f.context, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it("refuses incomplete, private-field, duplicate and oversized recent replies but permits empty and large owned lists", async () => {
  let raw: unknown = homeFixture();
  const f = homeAdapter(async () => raw),
    row = homeFixture().recentReceipts[0]!;
  try {
    for (const invalid of [
      null,
      {},
      { ...homeFixture(), contents: "private" },
      { ...homeFixture(), recentReceipts: [row, row] },
      {
        ...homeFixture(),
        recentReceipts: Array.from({ length: 11 }, (_, n) => ({
          ...row,
          id: homeId(100 + n),
        })),
      },
    ]) {
      raw = invalid;
      await expect(
        f.data.readHomeDashboard(f.context, homeRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    raw = {
      recentReceipts: [],
      recentShoppingLists: [],
      recentRecipes: [],
      themes: [],
      iconSets: [],
    };
    await expect(
      f.data.readHomeDashboard(f.context, homeRequest),
    ).resolves.toEqual(raw);
    raw = {
      ...homeFixture(),
      themes: Array.from({ length: 501 }, (_, n) => ({
        id: homeId(100 + n),
        name: "Synthetic theme",
      })),
    };
    await expect(
      f.data.readHomeDashboard(f.context, { recentLimit: 1 }),
    ).resolves.toEqual(raw);
  } finally {
    f.scope.clear();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "preserves %s instead of reporting empty Home collections",
  async (code) => {
    const f = homeAdapter(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        f.data.readHomeDashboard(f.context, homeRequest),
      ).rejects.toMatchObject({ code });
    } finally {
      f.scope.clear();
    }
  },
);
it.each(["caller", "session", "connection"] as const)(
  "rejects late replies after %s retirement",
  async (kind) => {
    const wait = deferredAuth<unknown>(),
      f = homeAdapter(async () => wait.promise),
      caller = new AbortController();
    const outcome = expect(
      f.data.readHomeDashboard(f.context, homeRequest, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") caller.abort();
    else if (kind === "session") f.scope.clear();
    else f.scope.select({ connectionId: homeId(2), mode: "hosted" });
    await outcome;
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    wait.resolve(homeFixture());
    f.scope.clear();
  },
);
it("bounds a held read and releases transport slots and timers for retry", async () => {
  vi.useFakeTimers();
  const wait = deferredAuth<unknown>();
  let slow = true;
  const f = homeAdapter(async () => (slow ? wait.promise : homeFixture()));
  try {
    const outcome = expect(
      f.data.readHomeDashboard(f.context, homeRequest),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(f.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      f.data.readHomeDashboard(f.context, homeRequest),
    ).resolves.toEqual(homeFixture());
    wait.resolve(homeFixture());
  } finally {
    f.scope.clear();
  }
});
it("refuses unsupported local adapter dispatch before invoking its transport", async () => {
  const f = homeAdapter(async () => homeFixture(), "local");
  try {
    await expect(
      f.data.readHomeDashboard(f.context, homeRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.scope.clear();
  }
});
it.each(["local", "hosted"] as const)(
  "refuses direct deferred native %s execution before credentials or IPC",
  async (mode) => {
    const f = homeAdapter(async () => homeFixture(), mode),
      invoke = vi.fn(),
      credentials = vi.fn(),
      callId = vi.fn(() => homeId(1));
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
          operation: "home-dashboard.read",
          context: f.context,
          request: homeRequest,
          signal: new AbortController().signal,
          dispatched: () => {},
        }),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      expect(invoke).not.toHaveBeenCalled();
      expect(credentials).not.toHaveBeenCalled();
      expect(callId).not.toHaveBeenCalled();
    } finally {
      f.scope.clear();
    }
  },
);
