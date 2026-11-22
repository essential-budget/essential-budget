import { afterEach, expect, it, vi } from "vitest";
const lifecycle = vi.hoisted(() => {
  const listeners = new Map<string, Array<() => void>>();
  vi.stubGlobal("window", {
    addEventListener(name: string, listener: () => void) {
      const entries = listeners.get(name) ?? [];
      entries.push(listener);
      listeners.set(name, entries);
    },
  });
  return {
    dispatch(name: string) {
      for (const listener of listeners.get(name) ?? []) listener();
    },
    clear() {
      listeners.clear();
    },
  };
});
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import { createHostedSubscriptions } from "../src/hosted-subscriptions.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";
import { authSession, browserConnection } from "./browser-auth-fixture.js";

class ClosingSocket extends SyntheticSocket {
  override close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    setTimeout(() => super.close(), 100);
  }
}
const cleanup: Array<() => void> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) dispose();
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  lifecycle.clear();
  SyntheticSocket.sockets = [];
});
it.each([
  { lastSubscriber: false, restoreDelay: 0 },
  { lastSubscriber: false, restoreDelay: 1000 },
  { lastSubscriber: true, restoreDelay: 0 },
  { lastSubscriber: true, restoreDelay: 1000 },
])(
  "prevents SDK page restoration after $restoreDelay ms with lastSubscriber=$lastSubscriber",
  async ({ lastSubscriber, restoreDelay }) => {
    vi.useFakeTimers();
    const scope = createAdapterScope();
    const connection = scope.select({
      connectionId: browserConnection.id,
      mode: "hosted",
    });
    const context = scope.bind(connection, readyBootstrap());
    const credentials = vi.fn(async () => ({
      userId: sessionUser,
      accessToken: authSession().access_token,
    }));
    const capability = createHostedSubscriptions({
      configuration: {
        projectReference: browserConnection.projectReference,
        publishableKey: browserConnection.publishableKey,
        userId: sessionUser,
      },
      context,
      scope,
      effects: { transport: ClosingSocket, credentials },
    });
    cleanup.push(capability.dispose);
    const request = {
      scope: { kind: "personal" as const, id: sessionUser },
      afterRevision: 0,
    };
    const observer = { change: vi.fn(), reconcile: vi.fn(), error: vi.fn() };
    const subscription = await capability.subscribe(context, request, observer);
    const admittedCalls = credentials.mock.calls.length;
    expect(SyntheticSocket.sockets).toHaveLength(1);
    const retiring = lastSubscriber ? subscription.dispose() : undefined;
    if (!lastSubscriber) capability.dispose();
    lifecycle.dispatch("pagehide");
    await vi.advanceTimersByTimeAsync(restoreDelay);
    expect(() => lifecycle.dispatch("pageshow")).not.toThrow();
    await vi.advanceTimersByTimeAsync(30000);
    await retiring;
    expect(SyntheticSocket.sockets).toHaveLength(1);
    expect(SyntheticSocket.sockets[0]?.readyState).toBe(3);
    expect(credentials).toHaveBeenCalledTimes(admittedCalls);
    expect(observer.change).not.toHaveBeenCalled();
    if (lastSubscriber) {
      await capability.subscribe(context, request, observer);
      expect(SyntheticSocket.sockets).toHaveLength(2);
      expect(SyntheticSocket.sockets[1]?.readyState).toBe(1);
    } else {
      await expect(
        capability.subscribe(context, request, observer),
      ).rejects.toMatchObject({ code: "cancelled" });
    }
  },
);
