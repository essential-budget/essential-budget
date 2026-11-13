import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { describe, expect, it, vi } from "vitest";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { flowCategoryOwnerFixture } from "./flow-category-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

function setup(
  execute: DataTransport["execute"],
  mode: "local" | "hosted" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(1), mode });
  const session = scope.bind(connection, {
    state: "ready",
    mode,
    instanceId: id(2),
    user: { id: id(3), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const transport = { execute: vi.fn(execute) };
  const adapter = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  return { scope, session, transport, adapter };
}

describe("bulk flow category replacement adapter correlation", () => {
  it.each(["local", "hosted"] as const)(
    "dispatches a strict replacement in the %s adapter contract",
    async (mode) => {
      const { command, receipt } = flowCategoryOwnerFixture();
      const state = setup(async (call) => {
        call.dispatched();
        return receipt;
      }, mode);
      try {
        await expect(
          state.adapter.mutateFlowCategoryReplacement(state.session, command),
        ).resolves.toEqual(receipt);
        expect(state.transport.execute).toHaveBeenCalledTimes(1);
        expect(state.transport.execute.mock.calls[0]![0]).toMatchObject({
          operation: "flow-category-replacement.mutate",
          context: state.session,
          request: command,
        });
        expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(
          true,
        );
      } finally {
        state.scope.clear();
      }
    },
  );
  it("accepts the committed revision of a valid empty batch", async () => {
    const { command, receipt } = flowCategoryOwnerFixture(true);
    const state = setup(async (call) => {
      call.dispatched();
      return receipt;
    });
    try {
      await expect(
        state.adapter.mutateFlowCategoryReplacement(state.session, command),
      ).resolves.toEqual(receipt);
      expect(receipt).toMatchObject({
        updatedCount: 0,
        scopeRevision: 6,
        entities: [],
        deleted: [],
      });
    } finally {
      state.scope.clear();
    }
  });
  it("keeps mismatched replies uncertain and frees the request slot for the unchanged retry", async () => {
    const { command, receipt } = flowCategoryOwnerFixture();
    let response: unknown = receipt;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    const badReplies = [
      { ...receipt, requestId: id(999) },
      { ...receipt, scopeRevision: receipt.scopeRevision + 1 },
      { ...receipt, updatedCount: 0 },
      { ...receipt, entities: [] },
      ...[{ budgetId: id(999) }, { categoryId: id(999) }].map((patch) => ({
        ...receipt,
        entities: receipt.entities.map((row) => ({
          ...row,
          entity: { ...row.entity, ...patch },
        })),
      })),
      { ...receipt, entities: [receipt.entities[0], receipt.entities[0]] },
      { ...receipt, deleted: [{ kind: "flow", id: id(999), version: 1 }] },
    ];
    try {
      for (const invalid of badReplies) {
        response = invalid;
        await expect(
          state.adapter.mutateFlowCategoryReplacement(state.session, command),
        ).rejects.toMatchObject({
          code: "transport_outcome_unknown",
          requestId: command.requestId,
        });
      }
      response = receipt;
      await expect(
        state.adapter.mutateFlowCategoryReplacement(state.session, command),
      ).resolves.toEqual(receipt);
      expect(
        state.transport.execute.mock.calls.every(
          ([call]) =>
            call.signal.aborted &&
            JSON.stringify(call.request) === JSON.stringify(command),
        ),
      ).toBe(true);
    } finally {
      state.scope.clear();
    }
  });
  it("refuses unknown command fields before transport", async () => {
    const { command, receipt } = flowCategoryOwnerFixture();
    const state = setup(async () => receipt);
    try {
      const forged = { ...command, actorId: id(3) };
      await expect(
        state.adapter.mutateFlowCategoryReplacement(state.session, forged),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(state.transport.execute).not.toHaveBeenCalled();
    } finally {
      state.scope.clear();
    }
  });
  it("retires a held dispatched reply after sign-out without accepting its rows", async () => {
    const { command, receipt } = flowCategoryOwnerFixture();
    let resolve: (value: unknown) => void = () => {};
    const held = new Promise<unknown>((yes) => {
      resolve = yes;
    });
    let notify: () => void = () => {};
    const dispatched = new Promise<void>((yes) => {
      notify = yes;
    });
    const state = setup(async (call) => {
      call.dispatched();
      notify();
      return held;
    });
    const pending = state.adapter.mutateFlowCategoryReplacement(
      state.session,
      command,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: command.requestId,
    });
    await dispatched;
    state.scope.clear();
    resolve(receipt);
    await assertion;
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  });
  it("reports deferred local support before preparing or dispatching IPC", async () => {
    const { command } = flowCategoryOwnerFixture();
    const effects = { callId: vi.fn(() => id(800)), invoke: vi.fn() };
    const transport = createNativeDataTransport(effects);
    const state = setup(transport.execute, "local");
    try {
      await expect(
        state.adapter.mutateFlowCategoryReplacement(state.session, command),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      expect(effects.callId).not.toHaveBeenCalled();
      expect(effects.invoke).not.toHaveBeenCalled();
      expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(
        true,
      );
    } finally {
      state.scope.clear();
    }
  });
  it("reports deferred native hosted support before credentials or IPC", async () => {
    const { command } = flowCategoryOwnerFixture();
    const effects = {
      callId: vi.fn(() => id(800)),
      invoke: vi.fn(),
      credentials: vi.fn(),
    };
    const transport = createNativeHostedDataTransport(
      {
        projectReference: "a".repeat(20),
        publishableKey: "sb_publishable_" + "p".repeat(32),
        userId: id(3),
      },
      effects,
    );
    const state = setup(transport.execute);
    try {
      await expect(
        state.adapter.mutateFlowCategoryReplacement(state.session, command),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
      expect(effects.callId).not.toHaveBeenCalled();
      expect(effects.credentials).not.toHaveBeenCalled();
      expect(effects.invoke).not.toHaveBeenCalled();
      expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(
        true,
      );
    } finally {
      state.scope.clear();
    }
  });
});
