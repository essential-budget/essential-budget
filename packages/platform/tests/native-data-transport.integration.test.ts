import { afterEach, describe, expect, it, vi } from "vitest";
import { budgetCommandSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createNativeDataTransport } from "../src/native-data-transport.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const ready = {
  state: "ready",
  mode: "local",
  instanceId: id,
  user: { id, email: null },
  instanceRole: "administrator",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: true,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
const request = budgetCommandSchema.parse({
  command: "budget.create",
  requestId: other,
  input: { name: "Synthetic", currency: "BHD" },
});
function harness(
  invoke: (
    command: "data_execute",
    arguments_: { payload: string },
  ) => Promise<unknown>,
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "local" });
  const effects = { invoke: vi.fn(invoke), callId: () => id };
  const adapter = createDataAdapter({
    connection,
    scope,
    transport: createNativeDataTransport(effects),
  });
  return { scope, connection, effects, adapter };
}
const reply = (value: unknown) =>
  JSON.stringify({ protocolVersion: 1, callId: id, status: "ok", value });

afterEach(() => vi.useRealTimers());

describe("native invocation orchestration with an injected IPC effect", () => {
  it("keeps slow local bootstrap pending beyond ordinary request deadlines", async () => {
    vi.useFakeTimers();
    let complete: (value: unknown) => void = () => {};
    const state = harness(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const settled = vi.fn();
    const pending = state.adapter.bootstrap(state.connection);
    void pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(settled).not.toHaveBeenCalled();
    complete(reply(ready));
    await expect(pending).resolves.toEqual(ready);
    expect(state.effects.invoke).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still bounds concurrent local waits and releases them after cancellation", async () => {
    vi.useFakeTimers();
    let complete: (value: unknown) => void = () => {};
    const effect = new Promise((resolve) => {
      complete = resolve;
    });
    const state = harness(() => effect);
    const controller = new AbortController();
    const outcomes = Array.from({ length: 4 }, () =>
      expect(
        state.adapter.bootstrap(state.connection, {
          signal: controller.signal,
        }),
      ).rejects.toEqual(platformError("cancelled")),
    );
    await expect(state.adapter.bootstrap(state.connection)).rejects.toEqual(
      platformError("retry_later"),
    );
    await vi.advanceTimersByTimeAsync(120_000);
    expect(state.effects.invoke).toHaveBeenCalledTimes(4);
    controller.abort();
    await Promise.all(outcomes);
    // Stop waiting does not assert that the native owner stopped its lifecycle.
    complete(reply(ready));
    state.effects.invoke.mockResolvedValue(reply(ready));
    await expect(state.adapter.bootstrap(state.connection)).resolves.toEqual(
      ready,
    );
    expect(state.effects.invoke).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps local mutations bounded and reports an uncertain dispatched outcome", async () => {
    vi.useFakeTimers();
    let fail: (reason: unknown) => void = () => {};
    const state = harness(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const session = state.scope.bind(state.connection, ready);
    const outcome = expect(
      state.adapter.mutateBudget(session, request),
    ).rejects.toEqual(platformError("transport_outcome_unknown", other));
    await vi.advanceTimersByTimeAsync(10000);
    await outcome;
    fail(new Error("Synthetic late native failure"));
    await Promise.resolve();
    expect(state.effects.invoke).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("discards slow local completion after a connection change", async () => {
    vi.useFakeTimers();
    let complete: (value: unknown) => void = () => {};
    const state = harness(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const outcome = expect(
      state.adapter.bootstrap(state.connection),
    ).rejects.toEqual(platformError("cancelled"));
    await vi.advanceTimersByTimeAsync(120_000);
    state.scope.select({ connectionId: other, mode: "hosted" });
    await outcome;
    complete(reply(ready));
    await Promise.resolve();
    await expect(state.adapter.bootstrap(state.connection)).rejects.toEqual(
      platformError("cancelled"),
    );
    expect(state.effects.invoke).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("preserves a bounded native admission failure and supplies its own request correlation", async () => {
    const state = harness(async () => {
      throw platformError("retry_later", id);
    });
    const session = state.scope.bind(state.connection, ready);
    await expect(state.adapter.mutateBudget(session, request)).rejects.toEqual(
      platformError("retry_later", other),
    );
    expect(state.effects.invoke).toHaveBeenCalledTimes(1);
  });
  it("uses one fixed command and preserves recovery refusal from the native boundary", async () => {
    const state = harness(async (command, arguments_) => {
      expect(command).toBe("data_execute");
      const value: { operation: string } = JSON.parse(arguments_.payload);
      return value.operation === "bootstrap"
        ? reply(ready)
        : JSON.stringify({
            protocolVersion: 1,
            callId: id,
            status: "error",
            error: platformError("recovery_required"),
          });
    });
    const session = state.scope.bind(
      state.connection,
      await state.adapter.bootstrap(state.connection),
    );
    await expect(state.adapter.mutateBudget(session, request)).rejects.toEqual(
      platformError("recovery_required", other),
    );
    expect(state.effects.invoke.mock.calls.map(([command]) => command)).toEqual(
      ["data_execute", "data_execute"],
    );
    expect(JSON.parse(state.effects.invoke.mock.calls[1]![1].payload)).toEqual({
      protocolVersion: 1,
      callId: id,
      operation: "budget.mutate",
      context: session,
      request,
    });
  });

  it("does not expose malformed or incorrectly correlated native responses", async () => {
    for (const response of [
      "private diagnostics",
      JSON.stringify({
        protocolVersion: 1,
        callId: other,
        status: "ok",
        value: ready,
      }),
    ]) {
      const state = harness(async () => response);
      await expect(state.adapter.bootstrap(state.connection)).rejects.toEqual(
        platformError("retry_later"),
      );
    }
  });

  it("ignores late invocation completion after scope invalidation", async () => {
    let complete: (value: unknown) => void = () => {};
    const state = harness(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const outcome = expect(
      state.adapter.bootstrap(state.connection),
    ).rejects.toEqual(platformError("cancelled"));
    state.scope.clear();
    await outcome;
    complete(reply(ready));
    await Promise.resolve();
    expect(state.effects.invoke).toHaveBeenCalledTimes(1);
  });

  it("never invokes native code for an already-aborted call", async () => {
    const state = harness(async () => reply(ready));
    const controller = new AbortController();
    controller.abort();
    await expect(
      state.adapter.bootstrap(state.connection, { signal: controller.signal }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(state.effects.invoke).not.toHaveBeenCalled();
  });
});

it("reports the deferred native collection read as unavailable before invoking IPC", async () => {
  const state = harness(async () => reply(ready));
  const session = state.scope.bind(
    state.connection,
    await state.adapter.bootstrap(state.connection),
  );
  await expect(state.adapter.listBudgets(session)).rejects.toMatchObject({
    code: "capability_unavailable",
  });
  await expect(
    state.adapter.jobs.read(session, { jobId: id }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  await expect(
    state.adapter.jobs.cancel(session, {
      jobId: id,
      requestId: id,
      expectedVersion: 1,
    }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  await expect(
    state.adapter.requestReindex(session, {
      requestId: id,
      scope: { kind: "personal" },
      resource: "user_themes",
      language: "es",
    }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  expect(state.effects.invoke).toHaveBeenCalledTimes(1);
});

it("refuses category impact at the native transport before preparing an IPC request", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "local" });
  const session = scope.bind(connection, ready);
  const effects = { callId: vi.fn(() => id), invoke: vi.fn() };
  const dispatched = vi.fn();
  await expect(
    createNativeDataTransport(effects).execute({
      operation: "category-deletion.read",
      context: session,
      request: { budgetId: id, categoryId: other },
      signal: new AbortController().signal,
      dispatched,
    }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  expect(effects.callId).not.toHaveBeenCalled();
  expect(effects.invoke).not.toHaveBeenCalled();
  expect(dispatched).not.toHaveBeenCalled();
  scope.clear();
});

it("refuses flow impact at the native transport before preparing an IPC request", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "local" });
  const session = scope.bind(connection, ready);
  const effects = { callId: vi.fn(() => id), invoke: vi.fn() };
  const dispatched = vi.fn();
  await expect(
    createNativeDataTransport(effects).execute({
      operation: "flow-deletion.read",
      context: session,
      request: { budgetId: id, flowId: other },
      signal: new AbortController().signal,
      dispatched,
    }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  expect(effects.callId).not.toHaveBeenCalled();
  expect(effects.invoke).not.toHaveBeenCalled();
  expect(dispatched).not.toHaveBeenCalled();
  scope.clear();
});

it.each([
  "schedule-deletion.read",
  "schedule-timing.read",
  "flow-schedule-overview.read",
  "budget-occurrences.read",
  "history-transactions.read",
  "history-search.read",
] as const)(
  "refuses %s at the native transport before preparing an IPC request",
  async (operation) => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, ready);
    const effects = { callId: vi.fn(() => id), invoke: vi.fn() };
    const dispatched = vi.fn();
    await expect(
      createNativeDataTransport(effects).execute({
        operation,
        context: session,
        request: { budgetId: id, flowId: other, scheduleId: id },
        signal: new AbortController().signal,
        dispatched,
      }),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(effects.callId).not.toHaveBeenCalled();
    expect(effects.invoke).not.toHaveBeenCalled();
    expect(dispatched).not.toHaveBeenCalled();
    scope.clear();
  },
);
