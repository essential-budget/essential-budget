import { afterEach, expect, it, vi } from "vitest";
import {
  accountCommandSchema,
  categoryCommandSchema,
  budgetContentsRequestSchema,
  subscriptionRequestSchema,
  type CategoryEntity,
  type CategoryMutationResult,
  type CategoryListResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetEntrySession } from "../src/budget-entry-session.js";
import { createBudgetAccountSession } from "../src/budget-account-session.js";
import { createBudgetCategorySession } from "../src/budget-category-session.js";
import { createBrowserAccountJournal } from "../src/account-journal.js";
import { createBrowserCategoryJournal } from "../src/category-journal.js";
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
const parent: CategoryEntity = {
  id,
  budgetId: id,
  name: "Synthetic parent",
  description: null,
  iconName: null,
  type: "expense",
  parentId: null,
  sortOrder: "1",
  version: 1,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
};
const child: CategoryEntity = {
  ...parent,
  id: other,
  parentId: id,
  name: "Synthetic child",
  sortOrder: "2",
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.useRealTimers();
});
function fixture(storageAvailable = true) {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  let records: CategoryListResult = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 4,
    items: [parent, child],
  };
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(async () => ({
      ...records,
      items: [],
    })),
    listCategories: vi.fn<DataAdapter["listCategories"]>(async () => records),
    listFlows: vi.fn<DataAdapter["listFlows"]>(async () => ({
      ...records,
      items: [],
    })),
    mutateAccount: vi.fn<DataAdapter["mutateAccount"]>(async () => {
      throw platformError("retry_later");
    }),
    mutateCategory: vi.fn<DataAdapter["mutateCategory"]>(async () => {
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
            entityKind: "category",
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
      await Promise.all([accounts.settled(), categories.settled()]);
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
  const accountJournal = (budgetId: string) =>
    createBrowserAccountJournal(storage, { instance: id, user: id }, budgetId);
  const categoryJournal = (budgetId: string) =>
    createBrowserCategoryJournal(storage, { instance: id, user: id }, budgetId);
  const accounts: ReturnType<typeof createBudgetAccountSession> =
    createBudgetAccountSession({ ...base, journal: accountJournal });
  const categories: ReturnType<typeof createBudgetCategorySession> =
    createBudgetCategorySession({
      ...base,
      ...(storageAvailable ? { journal: categoryJournal } : {}),
    });
  cleanups.push(() => {
    lifetime.abort();
    entry.dispose();
  });
  return {
    entry,
    accounts,
    categories,
    data,
    categoryJournal,
    lifetime,
    observers,
    subscribe,
    stopped,
    foregroundListeners,
    setRecords(next: CategoryListResult) {
      records = next;
    },
  };
}
it("opens both financial collections from one coherent entry and follows complete category reads", async () => {
  const f = fixture();
  expect(f.categories.getSnapshot().collection).toBeNull();
  expect(f.subscribe).not.toHaveBeenCalled();
  await f.entry.open(id);
  const current = f.categories.getSnapshot();
  expect(current.collection?.getSnapshot().confirmed).toEqual([parent, child]);
  expect(f.subscribe).toHaveBeenCalledTimes(2);
  expect(f.subscribe.mock.calls[1]?.slice(0, 2)).toEqual([
    context,
    { scope: { kind: "budget", id }, afterRevision: 4 },
  ]);
  await vi.advanceTimersByTimeAsync(100);
  f.setRecords({
    budgetId: id,
    permission: "view",
    scopeRevision: 5,
    items: [parent, { ...child, name: "Remote child", version: 2 }],
  });
  f.observers[1]!.reconcile("reconnect");
  await vi.advanceTimersByTimeAsync(100);
  expect(current.collection?.getSnapshot()).toMatchObject({
    permission: "view",
    scopeRevision: 5,
  });
  expect(current.collection?.getSnapshot().rows[1]?.name).toBe("Remote child");
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 6,
    items: [parent],
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(current.collection?.getSnapshot().confirmed).toEqual([parent]);
  const reads = f.data.listCategories.mock.calls.length;
  for (const listener of f.foregroundListeners) listener();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.listCategories).toHaveBeenCalledTimes(reads + 1);
  f.lifetime.abort();
  expect(current.collection?.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
  });
  expect(f.accounts.getSnapshot().collection).toBeNull();
  expect(f.categories.getSnapshot().collection).toBeNull();
  expect(f.foregroundListeners.size).toBe(0);
});
it("recovers an uncertain child edit after financial reentry without replaying a stale draft", async () => {
  const f = fixture();
  await f.entry.open(id);
  const collection = f.categories.getSnapshot().collection!;
  const command = categoryCommandSchema.parse({
    command: "category.update",
    requestId,
    budgetId: id,
    categoryId: other,
    expectedVersion: 1,
    patch: { name: "Saved child", description: "Synthetic detail" },
  });
  f.data.mutateCategory.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(collection.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.categoryJournal(id).read()).toEqual([command]);
  f.entry.close();
  const saved = {
    ...child,
    name: "Saved child",
    description: "Synthetic detail",
    version: 2,
  };
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [parent, saved],
  });
  await f.entry.open(id);
  const recovered = f.categories.getSnapshot().collection!;
  expect(recovered.getSnapshot().rows[1]).toMatchObject({
    name: "Saved child",
    version: 2,
    pending: null,
  });
  expect(recovered.getSnapshot().pending).toHaveLength(1);
  f.data.mutateCategory.mockResolvedValue({
    requestId,
    entities: [{ kind: "category", entity: saved }],
    deleted: [],
    scopeRevision: 5,
  });
  await recovered.retry(requestId);
  expect(f.data.mutateCategory.mock.lastCall?.slice(0, 2)).toEqual([
    context,
    command,
  ]);
  expect(f.categoryJournal(id).read()).toEqual([]);
  expect(recovered.getSnapshot().confirmed).toEqual([parent, saved]);
});
it("invalidates both collections on category denial and permits explicit reopening after access returns", async () => {
  const f = fixture();
  await f.entry.open(id);
  const account = f.accounts.getSnapshot().collection!,
    category = f.categories.getSnapshot().collection!;
  f.data.listCategories.mockRejectedValueOnce(platformError("denied"));
  await expect(category.refresh()).rejects.toMatchObject({ code: "denied" });
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "denied",
    entry: null,
  });
  expect(account.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(category.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  await f.entry.open(id);
  expect(
    f.categories.getSnapshot().collection?.getSnapshot().confirmed,
  ).toEqual([parent, child]);
});
it("refuses an incomplete initial tree before exposing a category controller and retries after repair", async () => {
  const f = fixture();
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 4,
    items: [child],
  });
  await expect(f.entry.open(id)).rejects.toMatchObject({ code: "cancelled" });
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "error",
    error: { code: "retry_later" },
    entry: null,
  });
  expect(f.accounts.getSnapshot().collection).toBeNull();
  expect(f.categories.getSnapshot().collection).toBeNull();
  f.setRecords({
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [parent, child],
  });
  await f.entry.open(id);
  expect(
    f.categories.getSnapshot().collection?.getSnapshot().confirmed,
  ).toEqual([parent, child]);
});
it("keeps categories readable when durable storage is unavailable and blocks dispatch", async () => {
  const f = fixture(false);
  await f.entry.open(id);
  const collection = f.categories.getSnapshot().collection!;
  expect(collection.getSnapshot()).toMatchObject({
    recoveryError: true,
    confirmed: [parent, child],
  });
  await expect(
    collection.mutate({
      command: "category.create",
      requestId,
      budgetId: id,
      input: { name: "New", type: "expense" },
    }),
  ).rejects.toMatchObject({ code: "retry_later" });
  expect(f.data.mutateCategory).not.toHaveBeenCalled();
  await collection.refresh();
  expect(collection.getSnapshot().confirmed).toEqual([parent, child]);
});
it("coalesces shared invalidation into one reopening and admits later distinct revisions", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  for (const revision of [5, 6]) {
    const previousAccount = f.accounts.getSnapshot().collection!,
      previousCategory = f.categories.getSnapshot().collection!;
    const flowsBefore = f.data.listFlows.mock.calls.length;
    f.setRecords({
      budgetId: id,
      permission: "owner",
      scopeRevision: revision,
      items: [parent, child],
    });
    f.data.readChanges.mockImplementationOnce(async () => ({
      state: "changes",
      scope: { kind: "budget", id },
      afterRevision: revision - 1,
      scopeRevision: revision,
      minimumRetainedRevision: 0,
      changes: [
        {
          entityKind: "budget",
          entityId: id,
          entityVersion: revision,
          scopeRevision: revision,
          operation: "invalidate",
          requestId: null,
        },
      ],
    }));
    for (const listener of f.foregroundListeners) listener();
    await vi.advanceTimersByTimeAsync(100);
    expect(previousAccount.getSnapshot().closed).toBe(true);
    expect(previousCategory.getSnapshot().closed).toBe(true);
    expect(f.entry.getSnapshot()).toMatchObject({
      status: "ready",
      entry: { scopeRevision: revision },
    });
    expect(f.data.listFlows).toHaveBeenCalledTimes(flowsBefore + 1);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.entry.getSnapshot().status).toBe("ready");
    expect(f.data.listFlows).toHaveBeenCalledTimes(flowsBefore + 1);
  }
});

it.each(["lists", "cursors", "close-reopen"] as const)(
  "releases all four admitted account/category operations before replacement entry (%s)",
  async (mode) => {
    vi.useFakeTimers();
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "hosted" });
    const sessionContext = scope.bind(connection, readyBootstrap());
    const lifetime = new AbortController();
    const held = deferredAuth<unknown>();
    let holding = false;
    const execute = vi.fn<
      Parameters<typeof createDataAdapter>[0]["transport"]["execute"]
    >(async (call) => {
      call.dispatched();
      if (
        holding &&
        ["account.mutate", "category.mutate", "changes.read"].includes(
          call.operation,
        )
      )
        return held.promise;
      if (
        ["account.list", "category.list", "flow.list"].includes(call.operation)
      ) {
        const budgetId = budgetContentsRequestSchema.parse(
          call.request,
        ).budgetId;
        if (holding && budgetId === id && call.operation !== "flow.list")
          return held.promise;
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
        await Promise.all([accounts.settled(), categories.settled()]);
      },
    });
    const storage = memoryStorage();
    const accountJournal = (budgetId: string) =>
      createBrowserAccountJournal(
        storage,
        { instance: id, user: id },
        budgetId,
      );
    const categoryJournal = (budgetId: string) =>
      createBrowserCategoryJournal(
        storage,
        { instance: id, user: id },
        budgetId,
      );
    const base = {
      context: sessionContext,
      lifetime: lifetime.signal,
      entry,
      data,
    };
    const accounts: ReturnType<typeof createBudgetAccountSession> =
      createBudgetAccountSession({ ...base, journal: accountJournal });
    const categories: ReturnType<typeof createBudgetCategorySession> =
      createBudgetCategorySession({ ...base, journal: categoryJournal });
    cleanups.push(() => {
      lifetime.abort();
      entry.dispose();
      scope.clear();
    });
    await entry.open(id);
    const account = accounts.getSnapshot().collection!,
      category = categories.getSnapshot().collection!;
    holding = true;
    const reads =
      mode === "cursors"
        ? []
        : [account, category].map((collection) =>
            expect(collection.refresh()).rejects.toMatchObject({
              code: "cancelled",
            }),
          );
    const accountCommand = accountCommandSchema.parse({
      command: "account.create",
      requestId,
      budgetId: id,
      input: { name: "Pending account", balance: 0 },
    });
    const categoryCommand = categoryCommandSchema.parse({
      command: "category.create",
      requestId: other,
      budgetId: id,
      input: { name: "Pending category", type: "expense" },
    });
    const writes = [
      expect(account.mutate(accountCommand)).rejects.toMatchObject({
        code: "cancelled",
      }),
      expect(category.mutate(categoryCommand)).rejects.toMatchObject({
        code: "cancelled",
      }),
    ];
    await vi.advanceTimersByTimeAsync(mode === "cursors" ? 100 : 0);
    expect(execute.mock.calls).toHaveLength(7);
    if (mode === "close-reopen") entry.close();
    const opened = entry.open(other);
    await Promise.all([...reads, ...writes]);
    await expect(opened).resolves.toMatchObject({ budgetId: other });
    expect(account.getSnapshot()).toMatchObject({ closed: true, rows: [] });
    expect(category.getSnapshot()).toMatchObject({ closed: true, rows: [] });
    expect(accounts.getSnapshot().collection?.getSnapshot().budgetId).toBe(
      other,
    );
    expect(categories.getSnapshot().collection?.getSnapshot().budgetId).toBe(
      other,
    );
    expect(accountJournal(id).read()).toEqual([accountCommand]);
    expect(categoryJournal(id).read()).toEqual([categoryCommand]);
    held.resolve({});
    await vi.advanceTimersByTimeAsync(0);
    expect(
      categories.getSnapshot().collection?.getSnapshot().confirmed,
    ).toEqual([]);
    holding = false;
    await entry.open(id);
    expect(
      accounts.getSnapshot().collection?.getSnapshot().pending,
    ).toHaveLength(1);
    expect(
      categories.getSnapshot().collection?.getSnapshot().pending,
    ).toHaveLength(1);
  },
);

it("keeps convergence healthy while a category save defers its complete read", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const current = f.categories.getSnapshot(),
    collection = current.collection!;
  const held = deferredAuth<CategoryMutationResult>();
  f.data.mutateCategory.mockImplementationOnce(() => held.promise);
  const command = categoryCommandSchema.parse({
    command: "category.update",
    requestId,
    budgetId: id,
    categoryId: other,
    expectedVersion: 1,
    patch: { name: "Saved child" },
  });
  const saved = { ...child, name: "Saved child", version: 2 };
  const writing = collection.mutate(command);
  void writing.catch(() => {});
  const reads = f.data.listCategories.mock.calls.length,
    cursors = f.data.readChanges.mock.calls.length;
  try {
    f.observers[1]!.reconcile("reconnect");
    await vi.advanceTimersByTimeAsync(100);
    expect(f.data.readChanges.mock.calls.length).toBe(cursors + 1);
    expect(f.data.listCategories.mock.calls.length).toBe(reads);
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
      items: [parent, saved],
    });
    held.resolve({
      requestId,
      scopeRevision: 5,
      deleted: [],
      entities: [{ kind: "category", entity: saved }],
    });
    await writing;
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.listCategories.mock.calls.length).toBe(reads + 1);
  expect(current.convergence!.getSnapshot()).toMatchObject({
    error: null,
    revision: 5,
  });
  expect(collection.getSnapshot()).toMatchObject({
    scopeRevision: 5,
    pending: [],
    confirmed: [parent, saved],
  });
});

it("still checks current cursor authority while a category write is pending", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const collection = f.categories.getSnapshot().collection!;
  const held = deferredAuth<CategoryMutationResult>();
  f.data.mutateCategory.mockImplementationOnce(() => held.promise);
  const command = categoryCommandSchema.parse({
    command: "category.update",
    requestId,
    budgetId: id,
    categoryId: other,
    expectedVersion: 1,
    patch: { name: "Saved child" },
  });
  const writing = collection.mutate(command).catch(() => undefined);
  f.data.readChanges.mockRejectedValueOnce(platformError("denied"));
  f.observers[1]!.reconcile("reconnect");
  await vi.advanceTimersByTimeAsync(100);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "denied",
    entry: null,
  });
  expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  held.resolve({
    requestId,
    scopeRevision: 5,
    deleted: [],
    entities: [
      {
        kind: "category",
        entity: { ...child, name: "Saved child", version: 2 },
      },
    ],
  });
  await writing;
  expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(f.categoryJournal(id).read()).toEqual([command]);
});

it("refreshes complete financial contents after a committed category deletion invalidation", async () => {
  const f = fixture();
  let balance = 100;
  let revision = 4;
  f.data.listAccounts.mockImplementation(async () => ({
    budgetId: id,
    permission: "owner",
    scopeRevision: revision,
    items: [
      {
        id,
        budgetId: id,
        name: "Synthetic checking",
        type: "checking",
        description: null,
        iconName: null,
        sortOrder: "1",
        balance,
        bankAccountId: null,
        lastModifiedBy: null,
        version: revision - 3,
        createdAt: parent.createdAt,
        updatedAt: parent.updatedAt,
      },
    ],
  }));
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const previousCategory = f.categories.getSnapshot().collection!,
    previousAccount = f.accounts.getSnapshot().collection!;
  const flowsBefore = f.data.listFlows.mock.calls.length;
  f.data.mutateCategory.mockImplementationOnce(async () => {
    revision = 5;
    balance = 120;
    f.setRecords({
      budgetId: id,
      permission: "owner",
      scopeRevision: 5,
      items: [parent],
    });
    return {
      requestId,
      scopeRevision: 5,
      entities: [],
      deleted: [{ kind: "category", id: other, budgetId: id, version: 2 }],
    };
  });
  f.data.readChanges.mockImplementation(async (_context, raw) => {
    const request = subscriptionRequestSchema.parse(raw);
    return {
      ...request,
      state: "changes",
      scopeRevision: revision,
      minimumRetainedRevision: 0,
      changes:
        request.afterRevision < revision
          ? [
              {
                entityKind: "budget",
                entityId: id,
                entityVersion: 1,
                scopeRevision: revision,
                operation: "invalidate",
                requestId,
              },
            ]
          : [],
    };
  });
  await previousCategory.mutate({
    command: "category.delete",
    requestId,
    budgetId: id,
    categoryId: other,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(previousCategory.getSnapshot().closed).toBe(true);
  expect(previousAccount.getSnapshot().closed).toBe(true);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    entry: {
      scopeRevision: 5,
      accounts: [{ balance: 120 }],
      categories: [parent],
    },
  });
  expect(
    f.accounts.getSnapshot().collection!.getSnapshot().confirmed,
  ).toMatchObject([{ balance: 120 }]);
  expect(
    f.categories.getSnapshot().collection!.getSnapshot().confirmed,
  ).toEqual([parent]);
  expect(f.data.listFlows).toHaveBeenCalledTimes(flowsBefore + 1);
  expect(f.categoryJournal(id).read()).toEqual([]);
});
