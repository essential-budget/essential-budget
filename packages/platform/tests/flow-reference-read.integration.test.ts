import { afterEach, expect, it, vi } from "vitest";
import { flowListResultSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { populatedOccurrenceSnapshot } from "./budget-occurrence-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

function fixture() {
  const initial = populatedOccurrenceSnapshot();
  const flow = initial.flows[0]!;
  return flowListResultSchema.parse({
    budgetId: initial.budgetId,
    permission: initial.permission,
    scopeRevision: initial.scopeRevision,
    items: [
      flow,
      {
        ...flow,
        id: id(51),
        accountId: id(31),
        transferToAccountId: id(30),
        categoryId: id(41),
        schedules: [],
      },
      { ...flow, id: id(52), categoryId: id(42), schedules: [] },
    ],
  });
}
const request = {
  budgetId: id(20),
  reference: { kind: "account", id: id(30) },
};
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

it.each([
  { reference: request.reference, ids: [id(50), id(52)] },
  { reference: { kind: "category", id: id(40) }, ids: [id(50)] },
  { reference: { kind: "account", id: id(999) }, ids: [] },
  { reference: { kind: "category", id: id(999) }, ids: [] },
])(
  "reads exact base $reference references through the complete authorized transport",
  async ({ reference, ids }) => {
    const contents = fixture();
    const state = setup(async () => contents);
    try {
      await expect(
        state.adapter.listFlowReferences(state.session, {
          ...request,
          reference,
        }),
      ).resolves.toEqual({
        ...contents,
        reference,
        items: ids.map((target) =>
          contents.items.find((flow) => flow.id === target),
        ),
      });
      expect(state.transport.execute).toHaveBeenCalledTimes(1);
      expect(state.transport.execute.mock.calls[0]![0]).toMatchObject({
        operation: "flow.list",
        request: { budgetId: request.budgetId },
      });
      expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(
        true,
      );
    } finally {
      state.scope.clear();
    }
  },
);

it("rejects malformed queries before dispatch and never filters away invalid unmatched rows", async () => {
  const contents = fixture();
  let response: unknown = contents;
  const state = setup(async () => response);
  try {
    for (const invalid of [
      null,
      {},
      { ...request, actorId: id(3) },
      { ...request, reference: { kind: "account", id: null } },
    ])
      await expect(
        state.adapter.listFlowReferences(state.session, invalid),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    for (const invalid of [
      { ...contents, budgetId: id(21), items: [] },
      { ...contents, permission: "administrator" },
      { ...contents, scopeRevision: -1 },
      {
        ...contents,
        items: [contents.items[0], { ...contents.items[1], version: 0 }],
      },
      {
        ...contents,
        items: [contents.items[0], { ...contents.items[1], budgetId: id(21) }],
      },
      { ...contents, items: [...contents.items, contents.items[1]] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.listFlowReferences(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    response = { ...contents, items: [] };
    await expect(
      state.adapter.listFlowReferences(state.session, request),
    ).resolves.toMatchObject({ items: [], reference: request.reference });
  } finally {
    state.scope.clear();
  }
});

it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "keeps %s distinct from an empty selection",
  async (code) => {
    const state = setup(async () => {
      throw platformError(code);
    });
    try {
      await expect(
        state.adapter.listFlowReferences(state.session, request),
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
      state.adapter.listFlowReferences(state.session, request, {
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
      state.adapter.listFlowReferences(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(state.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
    slow = false;
    await expect(
      state.adapter.listFlowReferences(state.session, request),
    ).resolves.toMatchObject({ reference: request.reference });
    pending.resolve(fixture());
  } finally {
    state.scope.clear();
  }
});

it("refuses deferred native reads before transport dispatch", async () => {
  const state = setup(async () => fixture(), "local");
  try {
    await expect(
      state.adapter.listFlowReferences(state.session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(state.transport.execute).not.toHaveBeenCalled();
  } finally {
    state.scope.clear();
  }
});
