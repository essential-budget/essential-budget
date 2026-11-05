import { describe, expect, it, vi } from "vitest";
import { budgetCommandSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const accessToken =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id,
      session_id: other,
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id,
  user: { id, email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
const mutation = budgetCommandSchema.parse({
  command: "budget.delete",
  requestId: other,
  budgetId: id,
  expectedVersion: 1,
});
const receipt = {
  requestId: other,
  scopeRevision: 1,
  entities: [],
  deleted: [{ kind: "budget", id, version: 2 }],
};
function reply(
  value: unknown,
  status = 200,
  contentType: string | null = "application/json",
) {
  return JSON.stringify({
    protocolVersion: 1,
    callId: id,
    status,
    contentType,
    bodyBase64: Buffer.from(
      value === undefined ? "" : JSON.stringify(value),
    ).toString("base64"),
  });
}
function harness(next: () => Promise<unknown>) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "hosted" });
  const invoke = vi.fn(
    async (command: "hosted_data_execute", arguments_: { payload: string }) => {
      expect(command).toBe("hosted_data_execute");
      expect(typeof arguments_.payload).toBe("string");
      return next();
    },
  );
  const credentials = vi.fn(async () => ({ userId: id, accessToken }));
  const adapter = createDataAdapter({
    scope,
    connection,
    transport: createNativeHostedDataTransport(configuration, {
      callId: () => id,
      credentials,
      invoke,
    }),
  });
  return {
    scope,
    connection,
    invoke,
    credentials,
    adapter,
    initialize: async () =>
      scope.bind(connection, await adapter.bootstrap(connection)),
  };
}

describe("shared hosted adapter composed with native HTTP", () => {
  it("uses one fixed command and retains shared bootstrap, receipt validation and exact bytes", async () => {
    let count = 0;
    const state = harness(async () => reply(count++ === 0 ? ready : receipt));
    const session = await state.initialize();
    await expect(
      state.adapter.mutateBudget(session, mutation),
    ).resolves.toEqual(receipt);
    const calls = state.invoke.mock.calls.map(([command, args]) => {
      expect(command).toBe("hosted_data_execute");
      const value: {
        url: string;
        bodyBase64: string;
        configuration: unknown;
        accessToken: string;
      } = JSON.parse(args.payload);
      expect(value.configuration).toEqual(configuration);
      expect(value.accessToken).toBe(accessToken);
      return {
        url: value.url,
        body: JSON.parse(
          Buffer.from(value.bodyBase64, "base64").toString(),
        ) as unknown,
      };
    });
    expect(calls).toEqual([
      { url: origin + "/rest/v1/rpc/fn_session_bootstrap", body: {} },
      {
        url: origin + "/rest/v1/rpc/fn_budget_mutate",
        body: { request: mutation },
      },
    ]);
    expect(state.credentials).toHaveBeenCalledTimes(2);
  });
  it("distinguishes known native predispatch refusal from uncertain network and malformed IPC failures", async () => {
    for (const failure of [
      new Error("Native HTTP request failed"),
      "private transport diagnostics",
      "{",
      JSON.stringify({
        protocolVersion: 1,
        callId: other,
        status: 200,
        contentType: "application/json",
        bodyBase64: "e30=",
      }),
    ]) {
      let count = 0;
      const state = harness(async () => {
        if (count++ === 0) return reply(ready);
        if (failure instanceof Error) throw failure;
        return failure;
      });
      const session = await state.initialize();
      await expect(
        state.adapter.mutateBudget(session, mutation),
      ).rejects.toEqual(platformError("transport_outcome_unknown", other));
    }
    let count = 0;
    const state = harness(async () => {
      if (count++ === 0) return reply(ready);
      throw platformError("retry_later");
    });
    const session = await state.initialize();
    await expect(state.adapter.mutateBudget(session, mutation)).rejects.toEqual(
      platformError("retry_later", other),
    );
  });
  it("keeps shared HTTP status classification, encoding and redirect refusal", async () => {
    for (const [status, body, contentType, code] of [
      [401, undefined, null, "unauthenticated"],
      [429, undefined, null, "retry_later"],
      [307, undefined, null, "retry_later"],
      [204, undefined, null, "retry_later"],
      [200, ready, null, "retry_later"],
      [200, ready, "text/plain", "retry_later"],
    ] as const) {
      const state = harness(async () => reply(body, status, contentType));
      await expect(state.adapter.bootstrap(state.connection)).rejects.toEqual(
        platformError(code),
      );
    }
  });
  it("does not invoke after pre-abort and ignores late completion after a dispatched cancellation", async () => {
    const state = harness(async () => reply(ready));
    const controller = new AbortController();
    controller.abort();
    await expect(
      state.adapter.bootstrap(state.connection, { signal: controller.signal }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(state.invoke).not.toHaveBeenCalled();
    let complete: (value: unknown) => void = () => {};
    let count = 0;
    const pending = harness(async () =>
      count++ === 0
        ? reply(ready)
        : new Promise((resolve) => {
            complete = resolve;
          }),
    );
    const session = await pending.initialize();
    const outcome = expect(
      pending.adapter.mutateBudget(session, mutation),
    ).rejects.toEqual(platformError("transport_outcome_unknown", other));
    await vi.waitFor(() => expect(pending.invoke).toHaveBeenCalledTimes(2));
    pending.scope.clear();
    await outcome;
    complete(reply(receipt));
    await Promise.resolve();
  });
});
