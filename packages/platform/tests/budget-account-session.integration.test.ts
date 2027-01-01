import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
import { afterEach, expect, it, vi } from "vitest";
import {
  accountCommandSchema,
  budgetContentsRequestSchema,
  subscriptionRequestSchema,
  type AccountEntity,
  type AccountListResult,
  type SessionContext,
  type ChangeEnvelope,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetEntrySession } from "../src/budget-entry-session.js";
import { createBudgetAccountSession } from "../src/budget-account-session.js";
import { createBrowserAccountJournal } from "../src/account-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import type { SubscriptionCapability } from "../src/capability-contracts.js";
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
const account: AccountEntity = {
  id,
  budgetId: id,
  name: "Cash",
  description: null,
  iconName: null,
  balance: 250,
  type: "checking",
  sortOrder: "1",
  bankAccountId: null,
  lastModifiedBy: id,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  version: 1,
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.useRealTimers();
});
function fixture(
  options: {
    storage?: boolean;
    subscriptions?: boolean;
    aborted?: boolean;
  } = {},
) {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  if (options.aborted) lifetime.abort();
  const records = new Map<string, AccountListResult>([
    [
      id,
      { budgetId: id, permission: "owner", scopeRevision: 4, items: [account] },
    ],
    [
      other,
      {
        budgetId: other,
        permission: "edit",
        scopeRevision: 1,
        items: [
          { ...account, id: other, budgetId: other, name: "Other budget" },
        ],
      },
    ],
  ]);
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(
      async (_context, request) =>
        records.get(budgetContentsRequestSchema.parse(request).budgetId)!,
    ),
    listCategories: vi.fn<DataAdapter["listCategories"]>(
      async (_context, request) => ({
        ...records.get(budgetContentsRequestSchema.parse(request).budgetId)!,
        items: [],
      }),
    ),
    listFlows: vi.fn<DataAdapter["listFlows"]>(async (_context, request) => ({
      ...records.get(budgetContentsRequestSchema.parse(request).budgetId)!,
      items: [],
    })),
    mutateAccount: vi.fn<DataAdapter["mutateAccount"]>(async () => {
      throw platformError("retry_later");
    }),
    readChanges: vi.fn<DataAdapter["readChanges"]>(async (_context, raw) => {
      const request = subscriptionRequestSchema.parse(raw);
      const scopeRevision = records.get(request.scope.id)!.scopeRevision;
      const base = { ...request, scopeRevision, minimumRetainedRevision: 0 };
      return request.afterRevision > scopeRevision
        ? { ...base, state: "resync", reason: "revision-ahead" }
        : {
            ...base,
            state: "changes",
            changes: Array.from(
              { length: scopeRevision - request.afterRevision },
              (_, index) => ({
                entityKind: "account",
                entityId: request.scope.id,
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
    beforeRead: (): Promise<void> => session.settled(),
    context,
    lifetime: lifetime.signal,
    data,
  });
  const observers: Parameters<SubscriptionCapability["subscribe"]>[2][] = [];
  const disposeSubscription = vi.fn(async () => {});
  const subscribe = vi.fn<SubscriptionCapability["subscribe"]>(
    async (_context, _request, observer) => {
      observers.push(observer);
      observer.reconcile("initial");
      return { dispose: disposeSubscription };
    },
  );
  const storage = memoryStorage();
  const journal = vi.fn((budgetId: string) =>
    createBrowserAccountJournal(storage, { instance: id, user: id }, budgetId),
  );
  const foregroundListeners = new Set<() => void>();
  const foreground = vi.fn((listener: () => void) => {
    foregroundListeners.add(listener);
    return () => {
      foregroundListeners.delete(listener);
    };
  });
  const session: ReturnType<typeof createBudgetAccountSession> =
    createBudgetAccountSession({
      context,
      lifetime: lifetime.signal,
      entry,
      data,
      ...(options.storage === false ? {} : { journal }),
      ...(options.subscriptions === false
        ? {}
        : { subscriptions: { subscribe } }),
      foreground,
    });
  const owner = session;
  cleanups.push(() => {
    owner.dispose();
    entry.dispose();
    lifetime.abort();
  });
  return {
    session: owner,
    entry,
    data,
    records,
    lifetime,
    journal,
    storage,
    observers,
    subscribe,
    disposeSubscription,
    foreground,
    foregroundListeners,
  };
}
function hint(revision: number, budgetId = id): ChangeEnvelope {
  return {
    protocolVersion: 1,
    scope: { kind: "budget", id: budgetId },
    changes: [
      {
        entityKind: "account",
        entityId: budgetId,
        entityVersion: revision,
        scopeRevision: revision,
        operation: "upsert",
        requestId: null,
      },
    ],
  };
}
it("creates accounts only after coherent entry and owns the matching subscription and journal", async () => {
  const f = fixture();
  expect(f.session.getSnapshot()).toMatchObject({
    collection: null,
    convergence: null,
    budgetId: null,
  });
  expect(f.journal).not.toHaveBeenCalled();
  expect(f.subscribe).not.toHaveBeenCalled();
  await f.entry.open(id);
  const state = f.session.getSnapshot();
  expect(state.budgetId).toBe(id);
  expect(state.collection?.getSnapshot().confirmed).toEqual([account]);
  expect(f.journal).toHaveBeenCalledWith(id);
  expect(f.subscribe.mock.calls[0]?.slice(0, 2)).toEqual([
    context,
    { scope: { kind: "budget", id }, afterRevision: 4 },
  ]);
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.readChanges).toHaveBeenCalledOnce();
  expect(state.convergence?.getSnapshot()).toMatchObject({
    revision: 4,
    connection: "connected",
  });
});
it("clears old state immediately on switch, close and sign-out while preserving uncertain journals", async () => {
  const f = fixture();
  await f.entry.open(id);
  const old = f.session.getSnapshot().collection!;
  const held =
    deferredAuth<Awaited<ReturnType<DataAdapter["mutateAccount"]>>>();
  f.data.mutateAccount.mockReturnValue(held.promise);
  const command = accountCommandSchema.parse({
    command: "account.update",
    requestId,
    budgetId: id,
    accountId: id,
    expectedVersion: 1,
    patch: { name: "Changed" },
  });
  const writing = expect(old.mutate(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.advanceTimersByTimeAsync(0);
  const switching = f.entry.open(other);
  expect(old.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(f.session.getSnapshot().collection).toBeNull();
  await switching;
  await writing;
  expect(f.session.getSnapshot().collection?.getSnapshot().rows[0]?.name).toBe(
    "Other budget",
  );
  expect(f.journal(id).read()).toEqual([command]);
  held.resolve({
    requestId,
    entities: [
      { kind: "account", entity: { ...account, name: "Changed", version: 2 } },
    ],
    deleted: [],
    scopeRevision: 5,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.session.getSnapshot().collection?.getSnapshot().budgetId).toBe(
    other,
  );
  const next = f.session.getSnapshot().collection!;
  f.entry.close();
  expect(next.getSnapshot().closed).toBe(true);
  await f.entry.open(id);
  expect(
    f.session.getSnapshot().collection?.getSnapshot().pending[0]?.status,
  ).toBe("uncertain");
  f.lifetime.abort();
  expect(f.session.getSnapshot()).toMatchObject({
    closed: true,
    collection: null,
    budgetId: null,
  });
  expect(f.foregroundListeners.size).toBe(0);
});
it("repairs hinted and silent changes through authorized reads and refreshes on foreground", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const current = f.session.getSnapshot();
  f.records.set(id, {
    budgetId: id,
    permission: "view",
    scopeRevision: 5,
    items: [{ ...account, name: "Remote", version: 2 }],
  });
  f.observers[0]!.change(hint(5));
  expect(current.collection?.getSnapshot().rows[0]?.name).toBe("Cash");
  await vi.advanceTimersByTimeAsync(100);
  expect(current.collection?.getSnapshot()).toMatchObject({
    permission: "view",
    scopeRevision: 5,
  });
  expect(current.collection?.getSnapshot().rows[0]?.name).toBe("Remote");
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 6,
    items: [],
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(current.collection?.getSnapshot()).toMatchObject({
    rows: [],
    permission: "owner",
    scopeRevision: 6,
  });
  const count = f.data.readChanges.mock.calls.length;
  for (const listener of f.foregroundListeners) listener();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.readChanges).toHaveBeenCalledTimes(count + 1);
});
it("refreshes after local settlement and advances convergence only from a complete collection read", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const state = f.session.getSnapshot();
  const command = accountCommandSchema.parse({
    command: "account.adjustBalance",
    requestId,
    budgetId: id,
    accountId: id,
    expectedVersion: 1,
    input: { balance: 600 },
  });
  const updated = { ...account, balance: 600, version: 2 };
  f.data.mutateAccount.mockResolvedValue({
    requestId,
    entities: [{ kind: "account", entity: updated }],
    deleted: [],
    scopeRevision: 5,
  });
  await state.collection!.mutate(command);
  expect(state.collection!.getSnapshot()).toMatchObject({
    scopeRevision: 4,
    latestRevision: 5,
  });
  expect(state.convergence!.getSnapshot().revision).toBe(4);
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [updated, { ...account, id: other, name: "Concurrent account" }],
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(state.collection!.getSnapshot().rows).toHaveLength(2);
  expect(state.convergence!.getSnapshot().revision).toBe(5);
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "invalidates all entry data when the budget cursor reports %s",
  async (code) => {
    const f = fixture();
    await f.entry.open(id);
    const old = f.session.getSnapshot().collection!;
    f.data.readChanges.mockRejectedValue(platformError(code));
    await vi.advanceTimersByTimeAsync(100);
    expect(f.entry.getSnapshot()).toMatchObject({
      status: "denied",
      entry: null,
      budgetId: id,
      error: { code },
    });
    expect(f.session.getSnapshot().collection).toBeNull();
    expect(old.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  },
);
it("invalidates the entry on direct account write denial without waiting for a subscription", async () => {
  const f = fixture();
  await f.entry.open(id);
  const collection = f.session.getSnapshot().collection!;
  f.data.mutateAccount.mockRejectedValue(platformError("denied"));
  await expect(
    collection.mutate(
      accountCommandSchema.parse({
        command: "account.create",
        requestId,
        budgetId: id,
        input: { name: "New", balance: 0 },
      }),
    ),
  ).rejects.toMatchObject({ code: "denied" });
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "denied",
    entry: null,
  });
  expect(f.session.getSnapshot().collection).toBeNull();
});
it("keeps storage unavailable read-only and still repairs data without Realtime", async () => {
  const f = fixture({ storage: false, subscriptions: false });
  await f.entry.open(id);
  const collection = f.session.getSnapshot().collection!;
  expect(collection.getSnapshot().recoveryError).toBe(true);
  await expect(
    collection.mutate(
      accountCommandSchema.parse({
        command: "account.create",
        requestId,
        budgetId: id,
        input: { name: "New", balance: 0 },
      }),
    ),
  ).rejects.toMatchObject({ code: "retry_later" });
  expect(f.data.mutateAccount).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.data.readChanges).toHaveBeenCalledOnce();
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [],
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(collection.getSnapshot().rows).toEqual([]);
  expect(f.session.getSnapshot().convergence?.getSnapshot().connection).toBe(
    "unavailable",
  );
});
it("reopens a restored baseline once and exposes a bounded retry on repeated revision reversal", async () => {
  const f = fixture();
  await f.entry.open(id);
  const old = f.session.getSnapshot().collection!;
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    items: [],
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(old.getSnapshot().closed).toBe(true);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    entry: { scopeRevision: 2 },
  });
  await vi.advanceTimersByTimeAsync(100);
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 1,
    items: [],
  });
  for (const listener of f.foregroundListeners) listener();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "error",
    entry: null,
    error: { code: "retry_later" },
  });
  expect(f.session.getSnapshot().collection).toBeNull();
  await f.entry.refresh();
  expect(f.session.getSnapshot().collection?.getSnapshot().scopeRevision).toBe(
    1,
  );
});
it("reopens all entry contents after a restore hint and ignores a late cursor from a closed budget", async () => {
  const f = fixture();
  await f.entry.open(id);
  const old = f.session.getSnapshot().collection!;
  f.records.set(id, {
    budgetId: id,
    permission: "owner",
    scopeRevision: 5,
    items: [],
  });
  f.data.readChanges.mockResolvedValueOnce({
    state: "changes",
    scope: { kind: "budget", id },
    afterRevision: 4,
    scopeRevision: 5,
    minimumRetainedRevision: 0,
    changes: [{ ...hint(5).changes[0]!, entityKind: "restore" }],
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(old.getSnapshot().closed).toBe(true);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    entry: { destination: "accounts", scopeRevision: 5 },
  });
  const held = deferredAuth<Awaited<ReturnType<DataAdapter["readChanges"]>>>();
  f.data.readChanges.mockReturnValueOnce(held.promise);
  await vi.advanceTimersByTimeAsync(100);
  await f.entry.open(other);
  held.reject(platformError("denied"));
  await vi.advanceTimersByTimeAsync(0);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    budgetId: other,
  });
});
it("reopens all entry contents for a restore committed between the cursor and account reads", async () => {
  const f = fixture();
  await f.entry.open(id);
  const old = f.session.getSnapshot().collection!;
  const restored = {
    budgetId: id,
    permission: "owner" as const,
    scopeRevision: 5,
    items: [],
  };
  f.data.readChanges.mockImplementation(async (_context, raw) => {
    const request = subscriptionRequestSchema.parse(raw);
    const { scopeRevision } = f.records.get(id)!;
    // The restore commits after this cursor read and before the account read.
    f.records.set(id, restored);
    return {
      ...request,
      state: "changes",
      scopeRevision,
      minimumRetainedRevision: 0,
      changes:
        request.afterRevision < scopeRevision
          ? [{ ...hint(5).changes[0]!, entityKind: "restore" }]
          : [],
    };
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(old.getSnapshot()).toMatchObject({ closed: false, scopeRevision: 5 });
  f.observers[0]!.reconcile("reconnect");
  await vi.advanceTimersByTimeAsync(100);
  expect(old.getSnapshot().closed).toBe(true);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    entry: { scopeRevision: 5 },
  });
});
it("asks for a change again when the account read it joined is older", async () => {
  const f = fixture();
  await f.entry.open(id);
  await vi.advanceTimersByTimeAsync(100);
  const { collection, convergence } = f.session.getSnapshot();
  const older = f.records.get(id)!;
  const held = deferredAuth<AccountListResult>();
  f.data.listAccounts.mockReturnValueOnce(held.promise);
  const joined = collection!.refresh();
  // The change commits while the read already in flight still holds older rows.
  f.records.set(id, { ...older, scopeRevision: 5, items: [] });
  f.observers[0]!.change(hint(5));
  await vi.advanceTimersByTimeAsync(100);
  held.resolve(older);
  await joined;
  await vi.advanceTimersByTimeAsync(0);
  expect(convergence!.getSnapshot().revision).toBe(4);
  await vi.advanceTimersByTimeAsync(1000);
  expect(convergence!.getSnapshot().revision).toBe(5);
  expect(collection!.getSnapshot()).toMatchObject({
    scopeRevision: 5,
    rows: [],
  });
});
it("handles journal setup failure, reentrant initialization and already-ended lifetimes", async () => {
  const f = fixture();
  f.journal.mockImplementationOnce(() => {
    throw new Error("private storage setup");
  });
  await expect(f.entry.open(id)).rejects.toMatchObject({ code: "cancelled" });
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "error",
    entry: null,
    error: { code: "retry_later" },
  });
  let replacement: ReturnType<typeof f.entry.open> | undefined;
  f.journal.mockImplementationOnce((budgetId) => {
    replacement = f.entry.open(other);
    return createBrowserAccountJournal(
      f.storage,
      { instance: id, user: id },
      budgetId,
    );
  });
  await expect(f.entry.open(id)).rejects.toMatchObject({ code: "cancelled" });
  await replacement;
  expect(f.session.getSnapshot().budgetId).toBe(other);
  const changed = vi.fn(),
    stop = f.session.subscribe(changed);
  f.entry.close();
  expect(changed).toHaveBeenCalled();
  stop();
  f.session.dispose();
  f.session.subscribe(changed)();
  const ended = fixture({ aborted: true });
  expect(ended.session.getSnapshot()).toMatchObject({
    closed: true,
    collection: null,
  });
  expect(ended.subscribe).not.toHaveBeenCalled();
});

it("reopens all financial contents when retained history can no longer reveal an intervening restore", async () => {
  const f = fixture();
  await f.entry.open(id);
  const old = f.session.getSnapshot().collection!;
  f.records.set(id, {
    budgetId: id,
    permission: "view",
    scopeRevision: 8,
    items: [],
  });
  f.data.readChanges.mockResolvedValueOnce({
    state: "resync",
    reason: "history-pruned",
    scope: { kind: "budget", id },
    afterRevision: 4,
    scopeRevision: 8,
    minimumRetainedRevision: 6,
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(old.getSnapshot().closed).toBe(true);
  expect(f.entry.getSnapshot()).toMatchObject({
    status: "ready",
    entry: { permission: "view", scopeRevision: 8, destination: "accounts" },
  });
  expect(f.data.listCategories).toHaveBeenCalledTimes(2);
  expect(f.data.listFlows).toHaveBeenCalledTimes(2);
});

it.each(["account", "cursor", "close-reopen"] as const)(
  "releases active %s read and write slots before replacement entry",
  async (mode) => {
    vi.useFakeTimers();
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "hosted" });
    const context = scope.bind(connection, readyBootstrap());
    const lifetime = new AbortController();
    const read = deferredAuth<unknown>(),
      write = deferredAuth<unknown>();
    let holding = false;
    const execute = vi.fn<
      Parameters<typeof createDataAdapter>[0]["transport"]["execute"]
    >(async (call) => {
      call.dispatched();
      if (holding && call.operation === "account.mutate") return write.promise;
      if (holding && call.operation === "changes.read") return read.promise;
      if (
        holding &&
        call.operation === "account.list" &&
        budgetContentsRequestSchema.parse(call.request).budgetId === id
      )
        return read.promise;
      if (
        ["account.list", "category.list", "flow.list"].includes(call.operation)
      )
        return {
          budgetId: budgetContentsRequestSchema.parse(call.request).budgetId,
          permission: "owner",
          scopeRevision: 0,
          items: [],
        };
      throw platformError("capability_unavailable");
    });
    const data = createDataAdapter({
      connection,
      scope,
      transport: { execute },
    });
    const entry = createBudgetEntrySession({
      beforeRead: (): Promise<void> => session.settled(),
      context,
      lifetime: lifetime.signal,
      data,
    });
    const storage = memoryStorage();
    const session: ReturnType<typeof createBudgetAccountSession> =
      createBudgetAccountSession({
        context,
        lifetime: lifetime.signal,
        entry,
        data,
        journal: (budgetId) =>
          createBrowserAccountJournal(
            storage,
            { instance: id, user: id },
            budgetId,
          ),
      });
    const owner = session;
    cleanups.push(() => {
      owner.dispose();
      entry.dispose();
      lifetime.abort();
      scope.clear();
    });
    await entry.open(id);
    const collection = session.getSnapshot().collection!;
    holding = true;
    const reading =
      mode === "cursor"
        ? Promise.resolve()
        : expect(collection.refresh()).rejects.toMatchObject({
            code: "cancelled",
          });
    const writing = expect(
      collection.mutate(
        accountCommandSchema.parse({
          command: "account.create",
          requestId,
          budgetId: id,
          input: { name: "Pending", balance: 0 },
        }),
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    await vi.advanceTimersByTimeAsync(mode === "cursor" ? 100 : 0);
    expect(
      execute.mock.calls.filter(
        ([call]) => call.operation === "account.mutate",
      ),
    ).toHaveLength(1);
    if (mode === "cursor")
      expect(
        execute.mock.calls.filter(
          ([call]) => call.operation === "changes.read",
        ),
      ).toHaveLength(1);
    if (mode === "close-reopen") entry.close();
    const opened = entry.open(other);
    await Promise.all([reading, writing]);
    await expect(opened).resolves.toMatchObject({ budgetId: other });
    expect(session.getSnapshot().collection?.getSnapshot().budgetId).toBe(
      other,
    );
    read.resolve({
      budgetId: id,
      permission: "owner",
      scopeRevision: 0,
      items: [],
    });
    write.resolve({});
  },
);

it("reopens complete financial contents for successive distinct deletion invalidations", async () => {
  const f = fixture();
  await f.entry.open(id);
  for (const revision of [5, 6]) {
    const previous = f.session.getSnapshot().collection!;
    const categoriesBefore = f.data.listCategories.mock.calls.length;
    const flowsBefore = f.data.listFlows.mock.calls.length;
    f.records.set(id, {
      budgetId: id,
      permission: "owner",
      scopeRevision: revision,
      items: [],
    });
    f.data.readChanges.mockResolvedValueOnce({
      state: "changes",
      scope: { kind: "budget", id },
      afterRevision: revision - 1,
      scopeRevision: revision,
      minimumRetainedRevision: 0,
      changes: [
        {
          ...hint(revision).changes[0]!,
          entityKind: "budget",
          operation: "invalidate",
        },
      ],
    });
    for (const listener of f.foregroundListeners) listener();
    await vi.advanceTimersByTimeAsync(100);
    expect(previous.getSnapshot().closed).toBe(true);
    expect(f.entry.getSnapshot()).toMatchObject({
      status: "ready",
      entry: { scopeRevision: revision, destination: "accounts" },
    });
    expect(f.data.listCategories.mock.calls.length).toBe(categoriesBefore + 1);
    expect(f.data.listFlows.mock.calls.length).toBe(flowsBefore + 1);
  }
});
