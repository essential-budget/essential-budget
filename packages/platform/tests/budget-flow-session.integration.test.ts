import { afterEach, expect, it, vi } from "vitest";
import {
  flowCommandSchema,
  budgetContentsRequestSchema,
  subscriptionRequestSchema,
  type FlowEntity,
  type FlowMutationResult,
  type FlowListResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetEntrySession } from "../src/budget-entry-session.js";
import { createBudgetAccountSession } from "../src/budget-account-session.js";
import { createBudgetCategorySession } from "../src/budget-category-session.js";
import { createBudgetFlowSession } from "../src/budget-flow-session.js";
import { createBrowserAccountJournal } from "../src/account-journal.js";
import { createBrowserCategoryJournal } from "../src/category-journal.js";
import { createBrowserFlowJournal } from "../src/flow-journal.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataAdapter } from "../src/data-adapter.js";
import type { SubscriptionCapability } from "../src/capability-contracts.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002",
  requestId = "00000000-0000-4000-8000-000000000003";
const context: SessionContext = {
  connectionId: id,
  instanceId: id,
  userId: id,
  generation: 1,
  mode: "hosted",
};
const entity = {
  id,
  budgetId: id,
  name: "Synthetic flow",
  description: null,
  accountId: id,
  categoryId: id,
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  sortOrder: "1",
  version: 1,
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  schedules: [
    {
      id: other,
      budgetId: id,
      flowId: id,
      amount: 450,
      kind: "weekly",
      startDate: "2026-11-06",
      oneTimeDate: null,
      endDate: null,
      startingPosition: 1,
      intervalEvery: 1,
      weekdays: [5],
      monthDays: [],
      resolvedPositions: [],
      deletedPositions: [],
      version: 1,
      createdAt: "2026-11-06T00:00:00.000Z",
      updatedAt: "2026-11-06T00:00:00.000Z",
    },
  ],
} satisfies FlowEntity;
const command = flowCommandSchema.parse({
  command: "flow.update",
  requestId,
  budgetId: id,
  flowId: id,
  expectedVersion: 1,
  patch: {
    name: "Saved flow",
    schedules: [
      {
        id: other,
        amount: 700,
        timing: {
          kind: "weekly",
          startingPosition: 1,
          endDate: null,
          startDate: "2026-11-06",
          intervalEvery: 1,
          weekdays: [1, 5],
        },
      },
    ],
  },
});
const saved: FlowEntity = {
  ...entity,
  name: "Saved flow",
  version: 2,
  schedules: [
    { ...entity.schedules[0]!, amount: 700, weekdays: [1, 5], version: 2 },
  ],
};
const receipt: FlowMutationResult = {
  requestId,
  scopeRevision: 5,
  deleted: [],
  entities: [{ kind: "flow", entity: saved }],
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.useRealTimers();
});
function fixture(storageAvailable = true) {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  let records: FlowListResult = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 4,
    items: [entity],
  };
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(async () => ({
      ...records,
      items: [],
    })),
    listCategories: vi.fn<DataAdapter["listCategories"]>(async () => ({
      ...records,
      items: [],
    })),
    listFlows: vi.fn<DataAdapter["listFlows"]>(async () => records),
    mutateAccount: vi.fn<DataAdapter["mutateAccount"]>(async () => {
      throw platformError("retry_later");
    }),
    mutateCategory: vi.fn<DataAdapter["mutateCategory"]>(async () => {
      throw platformError("retry_later");
    }),
    mutateFlow: vi.fn<DataAdapter["mutateFlow"]>(async () => {
      throw platformError("retry_later");
    }),
    readChanges: vi.fn<DataAdapter["readChanges"]>(async (_context, raw) => {
      const request = subscriptionRequestSchema.parse(raw);
      return {
        ...request,
        state: "changes",
        scopeRevision: records.scopeRevision,
        minimumRetainedRevision: 0,
        changes: Array.from(
          { length: records.scopeRevision - request.afterRevision },
          (_, index) => ({
            entityKind: "flow",
            entityId: id,
            entityVersion: index + 1,
            scopeRevision: request.afterRevision + index + 1,
            operation: "upsert",
            requestId: null,
          }),
        ),
      };
    }),
  };
  const entry = createBudgetEntrySession({
    context,
    lifetime: lifetime.signal,
    data,
    beforeRead: async () => {
      await Promise.all(owners.map((owner) => owner.settled()));
    },
  });
  const storage = memoryStorage();
  const observers: Parameters<SubscriptionCapability["subscribe"]>[2][] = [];
  const stopped = vi.fn(async () => {});
  const subscribe = vi.fn<SubscriptionCapability["subscribe"]>(
    async (_context, _request, observer) => {
      observers.push(observer);
      observer.reconcile("initial");
      return { dispose: stopped };
    },
  );
  const foregroundListeners = new Set<() => void>();
  const foreground = (listener: () => void) => {
    foregroundListeners.add(listener);
    return () => {
      foregroundListeners.delete(listener);
    };
  };
  const base = {
    context,
    lifetime: lifetime.signal,
    entry,
    data,
    subscriptions: { subscribe },
    foreground,
  };
  const flowJournal = (budgetId: string) =>
    createBrowserFlowJournal(storage, { instance: id, user: id }, budgetId);
  const accounts = createBudgetAccountSession({
    ...base,
    journal: (budgetId) =>
      createBrowserAccountJournal(
        storage,
        { instance: id, user: id },
        budgetId,
      ),
  });
  const categories = createBudgetCategorySession({
    ...base,
    journal: (budgetId) =>
      createBrowserCategoryJournal(
        storage,
        { instance: id, user: id },
        budgetId,
      ),
  });
  const flows = createBudgetFlowSession({
    ...base,
    ...(storageAvailable ? { journal: flowJournal } : {}),
  });
  const owners = [accounts, categories, flows];
  cleanups.push(() => {
    lifetime.abort();
    entry.dispose();
  });
  return {
    entry,
    accounts,
    categories,
    flows,
    owners,
    data,
    storage,
    flowJournal,
    lifetime,
    observers,
    subscribe,
    stopped,
    foregroundListeners,
    setRecords(next: FlowListResult) {
      records = next;
    },
  };
}
it("owns all three collections and converges complete schedules through live, periodic and foreground repair", async () => {
  const f = fixture();
  expect(f.flows.getSnapshot().collection).toBeNull();
  await f.entry.open(id);
  const current = f.flows.getSnapshot();
  expect(current.collection?.getSnapshot().confirmed).toEqual([entity]);
  expect(f.subscribe).toHaveBeenCalledTimes(3);
  expect(f.subscribe.mock.calls[2]?.slice(0, 2)).toEqual([
    context,
    { scope: { kind: "budget", id }, afterRevision: 4 },
  ]);
  await vi.advanceTimersByTimeAsync(100);
  f.setRecords({
    budgetId: id,
    permission: "view",
    scopeRevision: 5,
    items: [saved],
  });
  f.observers[2]!.reconcile("reconnect");
  await vi.advanceTimersByTimeAsync(100);
  expect(current.collection?.getSnapshot()).toMatchObject({
    permission: "view",
    scopeRevision: 5,
    confirmed: [saved],
  });
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 6,
    items: [],
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(current.collection?.getSnapshot().confirmed).toEqual([]);
  const reads = f.data.listFlows.mock.calls.length;
  for (const listener of f.foregroundListeners) listener();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.listFlows).toHaveBeenCalledTimes(reads + 1);
  f.lifetime.abort();
  expect(current.collection?.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
  });
  for (const owner of f.owners)
    expect(owner.getSnapshot().collection).toBeNull();
  expect(f.foregroundListeners.size).toBe(0);
});
it("recovers an uncertain complete schedule save on reentry with exact payload and no recovered optimism", async () => {
  const f = fixture();
  await f.entry.open(id);
  const collection = f.flows.getSnapshot().collection!;
  f.data.mutateFlow.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(collection.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.flowJournal(id).read()).toEqual([command]);
  f.entry.close();
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [saved],
  });
  await f.entry.open(id);
  const recovered = f.flows.getSnapshot().collection!;
  expect(recovered.getSnapshot().rows[0]).toMatchObject({
    name: "Saved flow",
    version: 2,
    pending: null,
    schedules: [
      {
        id: other,
        amount: 700,
        timing: {
          kind: "weekly",
          startDate: "2026-11-06",
          intervalEvery: 1,
          weekdays: [1, 5],
          startingPosition: 1,
          endDate: null,
        },
      },
    ],
  });
  expect(recovered.getSnapshot().confirmed).toEqual([saved]);
  expect(recovered.getSnapshot().pending).toHaveLength(1);
  f.data.mutateFlow.mockResolvedValue(receipt);
  await recovered.retry(requestId);
  expect(f.data.mutateFlow.mock.lastCall?.slice(0, 2)).toEqual([
    context,
    command,
  ]);
  expect(f.flowJournal(id).read()).toEqual([]);
  expect(recovered.getSnapshot().confirmed).toEqual([saved]);
});
it.each(["accounts", "categories", "flows"] as const)(
  "retires every financial collection after %s access is revoked",
  async (kind) => {
    const f = fixture();
    await f.entry.open(id);
    const previous = f.owners.map((owner) => owner.getSnapshot().collection!);
    const denied = {
      accounts: f.data.listAccounts,
      categories: f.data.listCategories,
      flows: f.data.listFlows,
    }[kind];
    denied.mockRejectedValueOnce(platformError("denied"));
    await expect(
      f[kind].getSnapshot().collection!.refresh(),
    ).rejects.toMatchObject({ code: "denied" });
    expect(f.entry.getSnapshot()).toMatchObject({
      status: "denied",
      entry: null,
    });
    for (const collection of previous)
      expect(collection.getSnapshot()).toMatchObject({
        closed: true,
        rows: [],
      });
    await f.entry.open(id);
    expect(f.flows.getSnapshot().collection?.getSnapshot().confirmed).toEqual([
      entity,
    ]);
  },
);
it("keeps flow reads usable without durable storage and refuses dispatch", async () => {
  const f = fixture(false);
  await f.entry.open(id);
  const collection = f.flows.getSnapshot().collection!;
  expect(collection.getSnapshot()).toMatchObject({
    recoveryError: true,
    confirmed: [entity],
  });
  await expect(collection.mutate(command)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.mutateFlow).not.toHaveBeenCalled();
  await collection.refresh();
  expect(collection.getSnapshot().confirmed).toEqual([entity]);
});
it("refuses duplicate schedule identities across aggregates and reopens after complete repair", async () => {
  const f = fixture();
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 4,
    items: [
      entity,
      {
        ...entity,
        id: requestId,
        name: "Second flow",
        schedules: entity.schedules.map((schedule) => ({
          ...schedule,
          flowId: requestId,
        })),
      },
    ],
  });
  await expect(f.entry.open(id)).rejects.toMatchObject({ code: "cancelled" });
  expect(f.entry.getSnapshot()).toMatchObject({ status: "error", entry: null });
  for (const owner of f.owners)
    expect(owner.getSnapshot().collection).toBeNull();
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [saved],
  });
  await f.entry.open(id);
  expect(f.flows.getSnapshot().collection?.getSnapshot().confirmed).toEqual([
    saved,
  ]);
});
it.each(["budget", "restore"] as const)(
  "coalesces %s invalidation from flows and allows a later distinct revision",
  async (kind) => {
    const f = fixture();
    await f.entry.open(id);
    await vi.advanceTimersByTimeAsync(100);
    for (const revision of [5, 6]) {
      const previous = f.owners.map((owner) => owner.getSnapshot().collection!);
      f.setRecords({
        budgetId: id,
        permission: "owner",
        scopeRevision: revision,
        items: [saved],
      });
      f.data.readChanges.mockImplementationOnce(async () => ({
        state: "changes",
        scope: { kind: "budget", id },
        afterRevision: revision - 1,
        scopeRevision: revision,
        minimumRetainedRevision: 0,
        changes: [
          {
            entityKind: kind,
            entityId: id,
            entityVersion: revision,
            scopeRevision: revision,
            operation: kind === "budget" ? "invalidate" : "upsert",
            requestId: null,
          },
        ],
      }));
      const opened = vi.fn();
      const unsubscribe = f.entry.subscribe(() => {
        if (f.entry.getSnapshot().status === "ready") opened();
      });
      f.observers.at(-1)!.reconcile("reconnect");
      for (const listener of f.foregroundListeners) listener();
      await vi.advanceTimersByTimeAsync(200);
      for (const collection of previous)
        expect(collection.getSnapshot().closed).toBe(true);
      expect(opened).toHaveBeenCalledOnce();
      expect(f.entry.getSnapshot()).toMatchObject({
        status: "ready",
        entry: { scopeRevision: revision },
      });
      expect(f.flows.getSnapshot().collection?.getSnapshot().confirmed).toEqual(
        [saved],
      );
      unsubscribe();
    }
  },
);
it("bounds repeated unavailable cursor history across all three owners", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  f.data.readChanges.mockImplementation(async (_context, raw) => {
    const request = subscriptionRequestSchema.parse(raw);
    return {
      ...request,
      state: "resync",
      reason: "history-pruned",
      scopeRevision: request.afterRevision + 1,
      minimumRetainedRevision: request.afterRevision + 1,
    };
  });
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [saved],
  });
  const opened = vi.fn();
  const stop = f.entry.subscribe(() => {
    if (f.entry.getSnapshot().status === "ready") opened();
  });
  for (const listener of f.foregroundListeners) listener();
  await vi.advanceTimersByTimeAsync(300);
  expect(opened).toHaveBeenCalledOnce();
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "error",
    error: { code: "retry_later" },
    entry: null,
  });
  for (const owner of f.owners)
    expect(owner.getSnapshot().collection).toBeNull();
  stop();
});
it("continues authority checks during schedule saves and refreshes complete aggregates after settling", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const current = f.flows.getSnapshot(),
    collection = current.collection!;
  const held = deferredAuth<FlowMutationResult>();
  f.data.mutateFlow.mockImplementationOnce(() => held.promise);
  const writing = collection.mutate(command);
  void writing.catch(() => {});
  const reads = f.data.listFlows.mock.calls.length,
    cursors = f.data.readChanges.mock.calls.length;
  try {
    f.observers[2]!.reconcile("reconnect");
    await vi.advanceTimersByTimeAsync(100);
    expect(f.data.readChanges.mock.calls.length).toBe(cursors + 1);
    expect(f.data.listFlows.mock.calls.length).toBe(reads);
    expect(current.convergence!.getSnapshot()).toMatchObject({
      error: null,
      revision: 4,
    });
    expect(collection.getSnapshot()).toMatchObject({
      scopeRevision: 4,
      pending: [{ status: "saving" }],
    });
  } finally {
    f.setRecords({
      budgetId: id,
      permission: "owner",
      scopeRevision: 5,
      items: [saved],
    });
    held.resolve(receipt);
    await writing;
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.listFlows.mock.calls.length).toBe(reads + 1);
  expect(current.convergence!.getSnapshot()).toMatchObject({
    error: null,
    revision: 5,
  });
  expect(collection.getSnapshot()).toMatchObject({
    scopeRevision: 5,
    pending: [],
    confirmed: [saved],
  });
});
it("revokes all financial views during a pending save and preserves the uncertain command", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const previous = f.owners.map((owner) => owner.getSnapshot().collection!);
  const held = deferredAuth<FlowMutationResult>();
  f.data.mutateFlow.mockImplementationOnce(() => held.promise);
  const writing = f.flows
    .getSnapshot()
    .collection!.mutate(command)
    .catch(() => undefined);
  f.data.readChanges.mockRejectedValueOnce(platformError("denied"));
  f.observers[2]!.reconcile("reconnect");
  await vi.advanceTimersByTimeAsync(100);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "denied",
    entry: null,
  });
  for (const collection of previous)
    expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  held.resolve(receipt);
  await writing;
  for (const collection of previous)
    expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(f.flowJournal(id).read()).toEqual([command]);
});
it.each(["lists", "cursors", "close-reopen"] as const)(
  "drains all four admitted financial requests before replacement entry (%s)",
  async (mode) => {
    vi.useFakeTimers();
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "hosted" });
    const sessionContext = scope.bind(connection, readyBootstrap());
    const lifetime = new AbortController(),
      held = deferredAuth<unknown>();
    let holding = false;
    const execute = vi.fn<
      Parameters<typeof createDataAdapter>[0]["transport"]["execute"]
    >(async (call) => {
      call.dispatched();
      if (
        holding &&
        [
          "account.mutate",
          "category.mutate",
          "flow.mutate",
          "changes.read",
        ].includes(call.operation)
      )
        return held.promise;
      if (
        ["account.list", "category.list", "flow.list"].includes(call.operation)
      ) {
        const budgetId = budgetContentsRequestSchema.parse(
          call.request,
        ).budgetId;
        if (holding && budgetId === id) return held.promise;
        return { budgetId, permission: "owner", scopeRevision: 0, items: [] };
      }
      throw platformError("capability_unavailable");
    });
    const data = createDataAdapter({
      connection,
      scope,
      transport: { execute },
    });
    const entry = createBudgetEntrySession({
      context: sessionContext,
      lifetime: lifetime.signal,
      data,
      beforeRead: async () => {
        await Promise.all(owners.map((owner) => owner.settled()));
      },
    });
    const storage = memoryStorage(),
      identity = { instance: id, user: id };
    const accountJournal = (budgetId: string) =>
      createBrowserAccountJournal(storage, identity, budgetId);
    const categoryJournal = (budgetId: string) =>
      createBrowserCategoryJournal(storage, identity, budgetId);
    const flowJournal = (budgetId: string) =>
      createBrowserFlowJournal(storage, identity, budgetId);
    const base = {
      context: sessionContext,
      lifetime: lifetime.signal,
      entry,
      data,
    };
    const accounts = createBudgetAccountSession({
      ...base,
      journal: accountJournal,
    });
    const categories = createBudgetCategorySession({
      ...base,
      journal: categoryJournal,
    });
    const flows = createBudgetFlowSession({ ...base, journal: flowJournal });
    const owners = [accounts, categories, flows];
    cleanups.push(() => {
      lifetime.abort();
      entry.dispose();
      scope.clear();
    });
    await entry.open(id);
    const account = accounts.getSnapshot().collection!,
      category = categories.getSnapshot().collection!,
      flow = flows.getSnapshot().collection!;
    const previous = [account, category, flow];
    holding = true;
    const reads =
      mode === "cursors"
        ? []
        : previous.map((collection) =>
            expect(collection.refresh()).rejects.toMatchObject({
              code: "cancelled",
            }),
          );
    const flowCommand = flowCommandSchema.parse({
      command: "flow.create",
      requestId: id,
      budgetId: id,
      input: {
        name: "Pending flow",
        accountId: id,
        categoryId: id,
        schedules: [],
      },
    });
    const writes = [
      expect(flow.mutate(flowCommand)).rejects.toMatchObject({
        code: "cancelled",
      }),
    ];
    await vi.advanceTimersByTimeAsync(mode === "cursors" ? 100 : 0);
    expect(execute.mock.calls).toHaveLength(7);
    if (mode === "close-reopen") entry.close();
    const opened = entry.open(other);
    await Promise.all([...reads, ...writes]);
    await expect(opened).resolves.toMatchObject({ budgetId: other });
    for (const collection of previous)
      expect(collection.getSnapshot()).toMatchObject({
        closed: true,
        rows: [],
      });
    for (const owner of owners)
      expect(owner.getSnapshot().collection?.getSnapshot().budgetId).toBe(
        other,
      );
    expect(accountJournal(id).read()).toEqual([]);
    expect(categoryJournal(id).read()).toEqual([]);
    expect(flowJournal(id).read()).toEqual([flowCommand]);
    held.resolve({});
    await vi.advanceTimersByTimeAsync(0);
    for (const owner of owners)
      expect(owner.getSnapshot().collection?.getSnapshot().confirmed).toEqual(
        [],
      );
    holding = false;
    await entry.open(id);
    expect(accounts.getSnapshot().collection?.getSnapshot().pending).toEqual(
      [],
    );
    expect(categories.getSnapshot().collection?.getSnapshot().pending).toEqual(
      [],
    );
    expect(flows.getSnapshot().collection?.getSnapshot().pending).toHaveLength(
      1,
    );
    expect(
      createBrowserFlowJournal(
        storage,
        { instance: other, user: id },
        id,
      ).read(),
    ).toEqual([]);
    expect(
      createBrowserFlowJournal(
        storage,
        { instance: id, user: other },
        id,
      ).read(),
    ).toEqual([]);
    expect(flowJournal(other).read()).toEqual([]);
  },
);
