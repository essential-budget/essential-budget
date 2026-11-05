import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createSessionBootstrap } from "../src/session-bootstrap.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";

function deferred() {
  let resolve: (value: unknown) => void = () => {};
  let reject: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function setup(
  execute: DataTransport["execute"] = async () => readyBootstrap(),
) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: sessionUser,
    mode: "hosted",
  });
  const transport = { execute: vi.fn(execute) };
  const data = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  const owner = createSessionBootstrap({ connection, scope, data });
  return { scope, connection, data, transport, owner };
}
afterEach(() => vi.useRealTimers());

describe("session-owned bootstrap", () => {
  it("hydrates once without feature fallback requests and binds the ready session", async () => {
    const state = setup();
    state.owner.hydrate(await state.data.bootstrap(state.connection));
    const snapshot = state.owner.getSnapshot();
    expect(snapshot.status).toBe("ready");
    expect(await state.owner.ensure()).toEqual(readyBootstrap());
    expect(await state.owner.ensure()).toEqual(readyBootstrap());
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    expect(state.owner.getSnapshot()).toBe(snapshot);
    if (snapshot.status !== "ready") throw new Error("Expected ready");
    expect(state.scope.captureSession(snapshot.context).signal.aborted).toBe(
      false,
    );
    expect(() => state.owner.hydrate(readyBootstrap())).toThrow();
  });

  it("deduplicates concurrent and reentrant fallback callers", async () => {
    const response = deferred();
    const state = setup(async () => response.promise);
    const statuses: string[] = [];
    const reentrant: Promise<unknown>[] = [];
    state.owner.subscribe(() => {
      const snapshot = state.owner.getSnapshot();
      statuses.push(snapshot.status);
      if (snapshot.status === "checking") reentrant.push(state.owner.ensure());
    });
    const calls = Array.from({ length: 12 }, () => state.owner.ensure());
    await Promise.resolve();
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    response.resolve(readyBootstrap());
    for (const value of await Promise.all([...calls, ...reentrant]))
      expect(value).toEqual(readyBootstrap());
    expect(statuses).toEqual(["checking", "ready"]);
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    state.owner.dispose();
  });

  it("cancels one caller without cancelling shared prerequisites or other callers", async () => {
    const response = deferred();
    const state = setup(async () => response.promise);
    const controller = new AbortController();
    const first = state.owner.ensure({ signal: controller.signal });
    const firstResult = expect(first).rejects.toEqual(
      platformError("cancelled"),
    );
    const second = state.owner.ensure();
    await Promise.resolve();
    controller.abort();
    await firstResult;
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(
      false,
    );
    response.resolve(readyBootstrap());
    expect(await second).toEqual(readyBootstrap());
    expect(state.owner.getSnapshot().status).toBe("ready");
  });

  it.each(["clear", "select", "dispose"] as const)(
    "invalidates pending work on %s and ignores a late result",
    async (action) => {
      const response = deferred();
      const state = setup(async () => response.promise);
      const pending = state.owner.ensure();
      const rejected = expect(pending).rejects.toEqual(
        platformError("cancelled"),
      );
      await Promise.resolve();
      if (action === "clear") state.scope.clear();
      else if (action === "select")
        state.scope.select({ connectionId: sessionUser, mode: "hosted" });
      else state.owner.dispose();
      await rejected;
      const signedOut = state.owner.getSnapshot();
      expect(signedOut).toEqual({ status: "signed-out" });
      response.resolve(readyBootstrap());
      await Promise.resolve();
      expect(state.owner.getSnapshot()).toBe(signedOut);
      await expect(state.owner.ensure()).rejects.toEqual(
        platformError("cancelled"),
      );
      state.owner.dispose();
    },
  );

  it("keeps another group's bootstrap isolated even when entity and user IDs repeat", async () => {
    const old = deferred();
    const state = setup(async () => old.promise);
    const previous = expect(state.owner.ensure()).rejects.toEqual(
      platformError("cancelled"),
    );
    await Promise.resolve();
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    const connection = state.scope.select({
      connectionId: sessionUser,
      mode: "hosted",
    });
    const ready = readyBootstrap();
    ready.instanceId = "00000000-0000-4000-8000-000000000099";
    const current = createSessionBootstrap({
      connection,
      scope: state.scope,
      data: {
        bootstrap: async () => ready,
        refreshBootstrap: async () => ready,
      },
    });
    expect(await current.ensure()).toEqual(ready);
    old.resolve(readyBootstrap());
    await previous;
    expect(state.owner.getSnapshot()).toEqual({ status: "signed-out" });
    expect(current.getSnapshot()).toMatchObject({
      status: "ready",
      context: {
        instanceId: ready.instanceId,
        generation: connection.generation,
      },
    });
    state.owner.dispose();
    expect(current.getSnapshot().status).toBe("ready");
  });

  it("distinguishes membership-required from denied and does not repeat required reads", async () => {
    const required = {
      state: "membership-required",
      mode: "hosted",
      instanceId: sessionUser,
      userId: sessionUser,
    };
    const state = setup(async () => required);
    expect(await state.owner.ensure()).toEqual(required);
    expect(await state.owner.ensure()).toEqual(required);
    expect(state.owner.getSnapshot()).toEqual({
      status: "required",
      bootstrap: required,
    });
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    const denied = setup(async () => {
      throw platformError("denied");
    });
    await expect(denied.owner.ensure()).rejects.toEqual(
      platformError("denied"),
    );
    expect(denied.owner.getSnapshot()).toMatchObject({
      status: "error",
      error: { code: "denied", retryable: false },
    });
    await expect(denied.owner.retry()).rejects.toEqual(platformError("denied"));
    expect(denied.transport.execute).toHaveBeenCalledTimes(1);
  });

  it("expires hosted reads, caches the failure, and permits one explicit retry", async () => {
    vi.useFakeTimers();
    const response = deferred();
    const state = setup(async () => response.promise);
    const timedOut = expect(state.owner.ensure()).rejects.toEqual(
      platformError("retry_later"),
    );
    await vi.advanceTimersByTimeAsync(1000);
    await timedOut;
    await expect(state.owner.ensure()).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    state.transport.execute.mockResolvedValue(readyBootstrap());
    expect(await state.owner.retry()).toEqual(readyBootstrap());
    expect(state.transport.execute).toHaveBeenCalledTimes(2);
    response.reject(new Error("late synthetic failure"));
    await Promise.resolve();
    expect(state.owner.getSnapshot().status).toBe("ready");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the selected scope on authentication loss", async () => {
    const state = setup(async () => {
      throw platformError("unauthenticated");
    });
    await expect(state.owner.ensure()).rejects.toEqual(
      platformError("unauthenticated"),
    );
    expect(state.owner.getSnapshot()).toEqual({ status: "signed-out" });
    expect(() => state.scope.captureConnection(state.connection)).toThrow();
    await expect(state.owner.retry()).rejects.toEqual(
      platformError("cancelled"),
    );
  });

  it("rejects invalid hydration without losing unknown state or allowing private diagnostics", () => {
    const state = setup();
    expect(() =>
      state.owner.hydrate({ state: "ready", secret: "synthetic" }),
    ).toThrow();
    expect(state.owner.getSnapshot()).toEqual({ status: "unknown" });
    expect(() =>
      state.owner.hydrate({
        state: "setup-required",
        mode: "local",
        instanceId: sessionUser,
      }),
    ).toThrow();
    expect(state.owner.getSnapshot()).toEqual({ status: "unknown" });
    state.owner.hydrate(readyBootstrap());
    expect(state.owner.getSnapshot().status).toBe("ready");
  });

  it("refuses hydration during an in-flight read and releases subscriptions on disposal", async () => {
    const response = deferred();
    const state = setup(async () => response.promise);
    const listener = vi.fn();
    const unsubscribe = state.owner.subscribe(listener);
    const pending = state.owner.ensure();
    const rejected = expect(pending).rejects.toEqual(
      platformError("cancelled"),
    );
    expect(() => state.owner.hydrate(readyBootstrap())).toThrow();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    state.owner.dispose();
    await rejected;
    const late = vi.fn();
    state.owner.subscribe(late)();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
  });

  it("does not dispatch a cancelled caller or erase an error on a cancelled retry", async () => {
    const controller = new AbortController();
    controller.abort();
    const state = setup(async () => {
      throw platformError("retry_later");
    });
    await expect(
      state.owner.ensure({ signal: controller.signal }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(state.owner.ensure()).rejects.toEqual(
      platformError("retry_later"),
    );
    const failure = state.owner.getSnapshot();
    await expect(
      state.owner.retry({ signal: controller.signal }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(state.owner.getSnapshot()).toBe(failure);
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
  });
});

it("refreshes current prerequisites once without a transient remount and preserves per-caller cancellation", async () => {
  const state = setup();
  await expect(state.owner.refresh()).rejects.toMatchObject({
    code: "invalid_input",
  });
  await state.owner.ensure();
  const ready = state.owner.getSnapshot();
  const response = deferred();
  state.transport.execute.mockImplementationOnce(async () => response.promise);
  const firstController = new AbortController();
  const first = state.owner.refresh({ signal: firstController.signal });
  const firstResult = expect(first).rejects.toMatchObject({
    code: "cancelled",
  });
  const second = state.owner.refresh();
  expect(state.owner.getSnapshot()).toBe(ready);
  firstController.abort();
  await firstResult;
  response.resolve({ ...readyBootstrap(), welcomeComplete: true });
  await expect(second).resolves.toMatchObject({ welcomeComplete: true });
  expect(state.transport.execute).toHaveBeenCalledTimes(2);
  expect(state.owner.getSnapshot()).toMatchObject({
    status: "ready",
    bootstrap: { welcomeComplete: true },
  });
  expect(state.transport.execute.mock.calls[1]?.[0].operation).toBe(
    "bootstrap.refresh",
  );
  const stopped = new AbortController();
  stopped.abort();
  await expect(
    state.owner.refresh({ signal: stopped.signal }),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(state.transport.execute).toHaveBeenCalledTimes(2);
  state.owner.dispose();
  await expect(state.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
});
it("shows a genuine refresh failure and performs only an explicit bounded retry", async () => {
  const state = setup();
  await state.owner.ensure();
  state.transport.execute.mockRejectedValueOnce(platformError("retry_later"));
  await expect(state.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(state.owner.getSnapshot()).toMatchObject({
    status: "error",
    error: { code: "retry_later" },
  });
  await expect(state.owner.ensure()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(state.transport.execute).toHaveBeenCalledTimes(2);
  await state.owner.retry();
  expect(state.owner.getSnapshot().status).toBe("ready");
  expect(state.transport.execute).toHaveBeenCalledTimes(3);
  state.owner.dispose();
});
