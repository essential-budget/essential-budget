import { describe, expect, it, vi } from "vitest";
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

describe("native invocation orchestration with an injected IPC effect", () => {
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
