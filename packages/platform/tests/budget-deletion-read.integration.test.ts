import { afterEach, expect, it, vi } from "vitest";
import { budgetDeletionImpactSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createNativeDataTransport } from "../src/native-data-transport.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";
const budgetId = id(20);
const request = { budgetId };
const fixture = () =>
  budgetDeletionImpactSchema.parse({
    budgetId,
    permission: "owner",
    name: "Synthetic budget",
    version: 1,
    scopeRevision: 0,
    ownerCount: 2,
    resourceToken: "b".repeat(64),
    blockers: {
      unclassifiedData: false,
      unsupportedFiles: false,
      unsettledDeliveries: false,
      unsupportedWork: true,
    },
    affected: {
      accounts: 0,
      categories: 0,
      flows: 0,
      schedules: 0,
      occurrenceChanges: 0,
      history: 0,
      transactions: 0,
      receipts: 0,
      shoppingLists: 0,
      recipes: 0,
      bankConnections: 0,
      bankTransactions: 0,
    },
    resources: {
      files: 4,
      pinnedImages: 2,
      backupGenerations: 3,
      publishedBackups: 1,
      activeJobs: 2,
      uncertainJobs: 1,
      enabledJobSchedules: 0,
    },
  });

function setup(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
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
    localRecoveryRequired: mode === "local",
    welcomeComplete: true,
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
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
afterEach(() => vi.useRealTimers());

it("dispatches the strict review and returns a detached complete snapshot", async () => {
  const raw = fixture();
  const state = setup(async () => raw);
  try {
    const result = await state.adapter.readBudgetDeletionImpact(
      state.session,
      request,
    );
    expect(result).toEqual(raw);
    expect(result).not.toBe(raw);
    expect(state.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "budget-deletion.read",
      request,
    });
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  } finally {
    state.scope.clear();
  }
});
it("rejects invalid requests before dispatch and mismatched or malformed snapshots before publication", async () => {
  let response: unknown = fixture();
  const state = setup(async () => response);
  try {
    for (const invalid of [null, {}, { ...request, actorId: id(3) }])
      await expect(
        state.adapter.readBudgetDeletionImpact(state.session, invalid),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    for (const invalid of [
      null,
      { ...fixture(), budgetId: id(21) },
      { ...fixture(), permission: "edit" },
      { ...fixture(), scopeRevision: -1 },
      { ...fixture(), resources: {} },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readBudgetDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    response = fixture();
    await expect(
      state.adapter.readBudgetDeletionImpact(state.session, request),
    ).resolves.toEqual(fixture());
  } finally {
    state.scope.clear();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "keeps %s distinct from an empty impact",
  async (code) => {
    const state = setup(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        state.adapter.readBudgetDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code });
    } finally {
      state.scope.clear();
    }
  },
);

it.each(["caller", "session", "connection"] as const)(
  "fences held results after %s cancellation",
  async (kind) => {
    const pending = deferred();
    const state = setup(async () => pending.promise);
    const controller = new AbortController();
    const outcome = expect(
      state.adapter.readBudgetDeletionImpact(state.session, request, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    if (kind === "caller") controller.abort();
    else if (kind === "session") state.scope.clear();
    else state.scope.select({ connectionId: id(4), mode: "hosted" });
    await outcome;
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    pending.resolve(fixture());
    state.scope.clear();
  },
);

it("bounds slow reads and releases admission for retry", async () => {
  vi.useFakeTimers();
  const pending = deferred();
  let slow = true;
  const state = setup(async () => (slow ? pending.promise : fixture()));
  try {
    const outcome = expect(
      state.adapter.readBudgetDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      state.adapter.readBudgetDeletionImpact(state.session, request),
    ).resolves.toMatchObject(fixture());
    pending.resolve(fixture());
  } finally {
    state.scope.clear();
  }
});

it("refuses deferred native reads before transport dispatch", async () => {
  const state = setup(async () => fixture(), "local");
  try {
    await expect(
      state.adapter.readBudgetDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(state.transport.execute).not.toHaveBeenCalled();
  } finally {
    state.scope.clear();
  }
});

it("also refuses direct deferred native transport use before invocation", async () => {
  const state = setup(async () => fixture(), "local");
  const invoke = vi.fn();
  const transport = createNativeDataTransport({ invoke, callId: () => id(1) });
  await expect(
    transport.execute({
      operation: "budget-deletion.read",
      context: state.session,
      request,
      signal: new AbortController().signal,
      dispatched: () => {},
    }),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  expect(invoke).not.toHaveBeenCalled();
  state.scope.clear();
});
