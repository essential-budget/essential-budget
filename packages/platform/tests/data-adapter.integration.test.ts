import { populatedOccurrenceSnapshot } from "./budget-occurrence-fixture.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  transactionCommandSchema,
  transactionEntitySchema,
  transactionMutationResultSchema,
  budgetCommandSchema,
  budgetOccurrencesSchema,
  budgetOccurrencePageRequestSchema,
  categoryCommandSchema,
  flowCommandSchema,
  resolutionCommandSchema,
  resolutionMutationResultSchema,
  scheduleEntityToProjection,
  type ResolutionCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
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
const command = budgetCommandSchema.parse({
  command: "budget.create",
  requestId: id,
  input: { name: "Synthetic", currency: "USD" },
});
const result = {
  requestId: id,
  scopeRevision: 1,
  entities: [
    {
      kind: "budget",
      entity: {
        id,
        name: "Synthetic",
        currency: "USD",
        receiptsFirst: false,
        shareDetailsVisibleToAll: false,
        sharingMode: "personal",
        isAiGenerated: false,
        themeId: null,
        iconSetId: null,
        permission: "owner",
        createdAt: "2026-10-18T00:00:00.000Z",
        updatedAt: "2026-10-18T00:00:00.000Z",
        version: 1,
      },
    },
  ],
  deleted: [],
};
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function setup(
  execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    return call.operation === "bootstrap" ? ready : result;
  },
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "hosted" });
  const session = scope.bind(connection, ready);
  const transport = { execute: vi.fn(execute) };
  const adapter = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  return { scope, connection, session, transport, adapter };
}
afterEach(() => vi.useRealTimers());

describe("coherent budget occurrence read adapter", () => {
  const request = { budgetId: id };
  const snapshot = {
    budgetId: id,
    permission: "view",
    scopeRevision: 7,
    accounts: [],
    categories: [],
    flows: [],
    changes: [],
    openTransactions: [],
    history: [],
  };
  function pageFor(value: unknown, input: unknown) {
    const snapshot = budgetOccurrencesSchema.safeParse(value);
    if (!snapshot.success) return value;
    const target = budgetOccurrencePageRequestSchema.parse(input);
    const items = snapshot.data[target.family];
    return {
      budgetId: snapshot.data.budgetId,
      permission: snapshot.data.permission,
      scopeRevision: snapshot.data.scopeRevision,
      family: target.family,
      afterId: target.afterId,
      nextAfterId: null,
      totalCount: items.length,
      items,
    };
  }
  it("validates the request and correlates a complete current snapshot", async () => {
    let response: unknown = snapshot;
    const state = setup(async (call) => {
      call.dispatched();
      return pageFor(response, call.request);
    });
    await expect(
      state.adapter.readBudgetOccurrences(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readBudgetOccurrences(state.session, request),
    ).resolves.toEqual(snapshot);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "budget-occurrences.read",
      request,
    });
    for (const invalid of [
      { ...snapshot, budgetId: other },
      { ...snapshot, scopeRevision: -1 },
      { ...snapshot, history: undefined },
      { ...snapshot, extra: true },
      { ...snapshot, permission: "administrator" },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readBudgetOccurrences(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    response = snapshot;
    await expect(
      state.adapter.readBudgetOccurrences(state.session, request),
    ).resolves.toEqual(snapshot);
    state.scope.clear();
  });
  it.each(["caller", "session", "connection"] as const)(
    "fences a late snapshot after %s cancellation",
    async (kind) => {
      const pending = deferred();
      const state = setup(async (call) => {
        call.dispatched();
        return pending.promise;
      });
      const controller = new AbortController();
      const outcome = expect(
        state.adapter.readBudgetOccurrences(state.session, request, {
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ code: "cancelled" });
      if (kind === "caller") controller.abort();
      else if (kind === "session") state.scope.clear();
      else state.scope.select({ connectionId: other, mode: "hosted" });
      await outcome;
      expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
        true,
      );
      pending.resolve(snapshot);
      state.scope.clear();
    },
  );
  it("bounds slow reads and releases admission for an explicit retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : pageFor(snapshot, call.request);
    });
    const outcome = expect(
      state.adapter.readBudgetOccurrences(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readBudgetOccurrences(state.session, request),
    ).resolves.toEqual(snapshot);
    pending.resolve(snapshot);
    state.scope.clear();
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "keeps %s distinct from empty collections",
    async (code) => {
      const state = setup(async (call) => {
        call.dispatched();
        throw platformError(code);
      });
      await expect(
        state.adapter.readBudgetOccurrences(state.session, request),
      ).rejects.toMatchObject({ code });
      state.scope.clear();
    },
  );
  it("keeps deferred native dispatch explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readBudgetOccurrences(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized budget ownership display", () => {
  const request = { budgetId: id };
  const ownership = { budgetId: id, version: 2, ownerCount: 3 };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readBudgetOwnership(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readBudgetOwnership(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "budget-ownership.read",
      request,
    });
    for (const invalid of [
      { ...ownership, budgetId: other },
      { ...ownership, ownerCount: 0 },
      { ...ownership, owners: [id] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readBudgetOwnership(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late ownership read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readBudgetOwnership(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("keeps deferred native ownership reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readBudgetOwnership(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized account deletion impact", () => {
  const request = { budgetId: id, accountId: other };
  const ownership = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    account: {
      id: other,
      budgetId: id,
      version: 2,
      name: "Synthetic checking",
      type: "checking",
      balance: 125,
      description: null,
      iconName: null,
      sortOrder: "1",
      bankAccountId: null,
      lastModifiedBy: null,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    affected: {
      flows: 0,
      schedules: 0,
      occurrenceChanges: 0,
      transactions: 0,
      history: 0,
    },
    replacements: [],
  };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readAccountDeletionImpact(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readAccountDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "account-deletion.read",
      request,
    });
    for (const invalid of [
      {
        ...ownership,
        budgetId: other,
        account: { ...ownership.account, budgetId: other },
      },
      { ...ownership, account: { ...ownership.account, id } },
      { ...ownership, affected: { ...ownership.affected, flows: -1 } },
      { ...ownership, owners: [id] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readAccountDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late deletion impact read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readAccountDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("bounds slow impact analysis and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : ownership;
    });
    const outcome = expect(
      state.adapter.readAccountDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readAccountDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("keeps deferred native deletion impact reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readAccountDeletionImpact(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized category deletion impact", () => {
  const request = { budgetId: id, categoryId: other };
  const ownership = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    category: {
      id: other,
      budgetId: id,
      version: 2,
      name: "Synthetic category",
      type: "expense",
      parentId: null,
      description: null,
      iconName: null,
      sortOrder: "1",
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    affected: {
      subcategories: 0,
      flows: 0,
      occurrenceChanges: 0,
      history: 0,
    },
    replacements: [],
  };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readCategoryDeletionImpact(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readCategoryDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "category-deletion.read",
      request,
    });
    for (const invalid of [
      {
        ...ownership,
        budgetId: other,
        category: { ...ownership.category, budgetId: other },
      },
      { ...ownership, category: { ...ownership.category, id } },
      { ...ownership, affected: { ...ownership.affected, flows: -1 } },
      { ...ownership, owners: [id] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readCategoryDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late deletion impact read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readCategoryDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("bounds slow impact analysis and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : ownership;
    });
    const outcome = expect(
      state.adapter.readCategoryDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readCategoryDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("keeps deferred native deletion impact reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readCategoryDeletionImpact(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized flow deletion impact", () => {
  const request = { budgetId: id, flowId: other };
  const ownership = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    flow: {
      id: other,
      budgetId: id,
      version: 2,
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
      schedules: [],
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    affected: {
      schedules: 0,
      occurrenceChanges: 0,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
      mappedProducts: 0,
      receiptSyncRules: 0,
    },
    changedAttributes: {
      name: 0,
      description: 0,
      accountId: 0,
      categoryId: 0,
      transferToAccountId: 0,
      amount: 0,
      sortOrder: 0,
      status: 0,
      payOnDate: 0,
      paidDate: 0,
    },
    replacements: [],
  };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readFlowDeletionImpact(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readFlowDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "flow-deletion.read",
      request,
    });
    for (const invalid of [
      {
        ...ownership,
        budgetId: other,
        flow: { ...ownership.flow, budgetId: other },
      },
      { ...ownership, flow: { ...ownership.flow, id } },
      { ...ownership, affected: { ...ownership.affected, schedules: -1 } },
      { ...ownership, owners: [id] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readFlowDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late deletion impact read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readFlowDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("bounds slow impact analysis and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : ownership;
    });
    const outcome = expect(
      state.adapter.readFlowDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readFlowDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("keeps deferred native deletion impact reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readFlowDeletionImpact(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized schedule deletion impact", () => {
  const scheduleId = "00000000-0000-4000-8000-000000000003";
  const request = { budgetId: id, flowId: other, scheduleId };
  const ownership = {
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    flow: {
      id: other,
      budgetId: id,
      version: 2,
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
      schedules: [
        {
          id: scheduleId,
          budgetId: id,
          flowId: other,
          amount: 125,
          kind: "one-time",
          oneTimeDate: "2026-10-18",
          startDate: null,
          intervalEvery: null,
          endDate: null,
          startingPosition: 1,
          weekdays: [],
          monthDays: [],
          resolvedPositions: [],
          deletedPositions: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          version: 1,
        },
      ],
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    scheduleId,
    affected: {
      occurrenceChanges: 0,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
    },
  };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readScheduleDeletionImpact(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readScheduleDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "schedule-deletion.read",
      request,
    });
    for (const target of [
      { ...request, flowId: id },
      { ...request, scheduleId: other },
    ])
      await expect(
        state.adapter.readScheduleDeletionImpact(state.session, target),
      ).rejects.toMatchObject({ code: "retry_later" });
    for (const invalid of [
      {
        ...ownership,
        budgetId: other,
        flow: {
          ...ownership.flow,
          budgetId: other,
          schedules: ownership.flow.schedules.map((row) => ({
            ...row,
            budgetId: other,
          })),
        },
      },
      { ...ownership, flow: { ...ownership.flow, id } },
      { ...ownership, affected: { ...ownership.affected, history: -1 } },
      { ...ownership, owners: [id] },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readScheduleDeletionImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late deletion impact read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readScheduleDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("bounds slow impact analysis and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : ownership;
    });
    const outcome = expect(
      state.adapter.readScheduleDeletionImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readScheduleDeletionImpact(state.session, request),
    ).resolves.toEqual(ownership);
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("cancels an admitted review without accepting a late snapshot", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const controller = new AbortController();
    const outcome = expect(
      state.adapter.readScheduleDeletionImpact(state.session, request, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    controller.abort();
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("keeps deferred native deletion impact reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readScheduleDeletionImpact(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("authorized schedule timing impact", () => {
  const scheduleId = "00000000-0000-4000-8000-000000000003";
  const timing = {
    kind: "one-time",
    oneTimeDate: "2026-10-19",
    endDate: null,
    startingPosition: 1,
  } as const;
  const request = { budgetId: id, flowId: other, scheduleId, timing };
  const ownership = {
    timing,
    change: { kind: "reset" },
    budgetId: id,
    permission: "owner",
    scopeRevision: 2,
    flow: {
      id: other,
      budgetId: id,
      version: 2,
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
      schedules: [
        {
          id: scheduleId,
          budgetId: id,
          flowId: other,
          amount: 125,
          kind: "one-time",
          oneTimeDate: "2026-10-18",
          startDate: null,
          intervalEvery: null,
          endDate: null,
          startingPosition: 1,
          weekdays: [],
          monthDays: [],
          resolvedPositions: [],
          deletedPositions: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          version: 1,
        },
      ],
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    scheduleId,
    affected: {
      occurrenceChanges: 0,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
    },
  };
  it("validates its target before dispatch and rejects malformed or foreign snapshots", async () => {
    let response: unknown = ownership;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readScheduleTimingImpact(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readScheduleTimingImpact(state.session, request),
    ).resolves.toEqual(ownership);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "schedule-timing.read",
      request,
    });
    for (const target of [
      { ...request, flowId: id },
      { ...request, scheduleId: other },
      { ...request, timing: { ...timing, oneTimeDate: "2026-10-20" } },
    ])
      await expect(
        state.adapter.readScheduleTimingImpact(state.session, target),
      ).rejects.toMatchObject({ code: "retry_later" });
    for (const invalid of [
      {
        ...ownership,
        budgetId: other,
        flow: {
          ...ownership.flow,
          budgetId: other,
          schedules: ownership.flow.schedules.map((row) => ({
            ...row,
            budgetId: other,
          })),
        },
      },
      { ...ownership, flow: { ...ownership.flow, id } },
      { ...ownership, affected: { ...ownership.affected, history: -1 } },
      { ...ownership, owners: [id] },
      { ...ownership, change: { kind: "unchanged" } },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readScheduleTimingImpact(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    state.scope.clear();
  });
  it("fences a late timing impact read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readScheduleTimingImpact(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(ownership);
  });
  it("bounds slow impact analysis and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : ownership;
    });
    const outcome = expect(
      state.adapter.readScheduleTimingImpact(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readScheduleTimingImpact(state.session, request),
    ).resolves.toEqual(ownership);
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("cancels an admitted review without accepting a late snapshot", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const controller = new AbortController();
    const outcome = expect(
      state.adapter.readScheduleTimingImpact(state.session, request, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    controller.abort();
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    pending.resolve(ownership);
    state.scope.clear();
  });
  it("keeps deferred native timing impact reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readScheduleTimingImpact(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("current reader schedule overview", () => {
  const scheduleId = "00000000-0000-4000-8000-000000000003";
  const request = { budgetId: id, flowId: other };
  const overview = {
    budgetId: id,
    permission: "view",
    scopeRevision: 2,
    flow: {
      id: other,
      budgetId: id,
      version: 2,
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
      schedules: [
        {
          id: scheduleId,
          budgetId: id,
          flowId: other,
          amount: 125,
          kind: "one-time",
          oneTimeDate: "2026-10-18",
          startDate: null,
          intervalEvery: null,
          endDate: null,
          startingPosition: 1,
          weekdays: [],
          monthDays: [],
          resolvedPositions: [],
          deletedPositions: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          version: 1,
        },
      ],
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    },
    customizationCounts: [{ scheduleId, count: 3 }],
  };
  it("validates requests and only accepts a complete current overview for the requested reader target", async () => {
    let response: unknown = overview;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.readFlowScheduleOverview(state.session, {
        ...request,
        userId: other,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.readFlowScheduleOverview(state.session, request),
    ).resolves.toEqual(overview);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "flow-schedule-overview.read",
      request,
    });
    for (const target of [
      { ...request, flowId: id },
      { ...request, budgetId: other },
    ])
      await expect(
        state.adapter.readFlowScheduleOverview(state.session, target),
      ).rejects.toMatchObject({ code: "retry_later" });
    for (const invalid of [
      { ...overview, customizationCounts: [] },
      { ...overview, customizationCounts: [{ scheduleId: other, count: 3 }] },
      { ...overview, customizationCounts: [{ scheduleId, count: -1 }] },
      {
        ...overview,
        customizationCounts: [
          { scheduleId, count: 3 },
          { scheduleId, count: 3 },
        ],
      },
      { ...overview, accepted: true },
      { ...overview, scopeRevision: -1 },
    ]) {
      response = invalid;
      await expect(
        state.adapter.readFlowScheduleOverview(state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    response = { ...overview, customizationCounts: [{ scheduleId, count: 0 }] };
    await expect(
      state.adapter.readFlowScheduleOverview(state.session, request),
    ).resolves.toEqual(response);
    state.scope.clear();
  });
  it("fences a late overview read when the session closes", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.readFlowScheduleOverview(state.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    state.scope.clear();
    await result;
    pending.resolve(overview);
  });
  it("bounds slow overview reads and releases its slot for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    let slow = true;
    const state = setup(async (call) => {
      call.dispatched();
      return slow ? pending.promise : overview;
    });
    const outcome = expect(
      state.adapter.readFlowScheduleOverview(state.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    slow = false;
    await expect(
      state.adapter.readFlowScheduleOverview(state.session, request),
    ).resolves.toEqual(overview);
    pending.resolve(overview);
    state.scope.clear();
  });
  it("cancels an admitted read without accepting a late snapshot", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const controller = new AbortController();
    const outcome = expect(
      state.adapter.readFlowScheduleOverview(state.session, request, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    controller.abort();
    await outcome;
    expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
      true,
    );
    pending.resolve(overview);
    state.scope.clear();
  });
  it("keeps deferred native overview reads explicitly unavailable", async () => {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(
      adapter.readFlowScheduleOverview(session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("personal budget navigation adapter", () => {
  const navigation = {
    selectedBudgetId: id,
    orderedBudgetIds: [id, other],
    version: 2,
    scopeRevision: 3,
  };
  const selection = {
    command: "budget.select" as const,
    requestId: id,
    expectedVersion: 1,
    budgetId: id,
  };
  const ordering = {
    command: "budget.reorder" as const,
    requestId: id,
    expectedVersion: 1,
    orderedBudgetIds: [id, other],
  };
  const receipt = { ...navigation, requestId: id };
  it("maps validated reads and correlated selection/ordering mutations", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      return call.operation === "budget-navigation.read" ? navigation : receipt;
    });
    await expect(
      state.adapter.readBudgetNavigation(state.session),
    ).resolves.toEqual(navigation);
    for (const command of [selection, ordering])
      await expect(
        state.adapter.mutateBudgetNavigation(state.session, command),
      ).resolves.toEqual(receipt);
    expect(
      state.transport.execute.mock.calls.map(([call]) => [
        call.operation,
        call.request,
      ]),
    ).toEqual([
      ["budget-navigation.read", {}],
      ["budget-navigation.mutate", selection],
      ["budget-navigation.mutate", ordering],
    ]);
    state.scope.clear();
  });
  it("rejects invalid commands before dispatch and treats uncorrelated committed replies as uncertain", async () => {
    let response: unknown = receipt;
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    for (const command of [
      { ...selection, userId: other },
      { ...ordering, orderedBudgetIds: [id, id] },
    ])
      await expect(
        state.adapter.mutateBudgetNavigation(state.session, command),
      ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    for (const next of [
      { ...receipt, requestId: other },
      { ...receipt, selectedBudgetId: other },
      { ...receipt, version: 4 },
      { ...receipt, orderedBudgetIds: [id, id] },
    ]) {
      response = next;
      await expect(
        state.adapter.mutateBudgetNavigation(state.session, selection),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    response = { ...receipt, orderedBudgetIds: [other, id] };
    await expect(
      state.adapter.mutateBudgetNavigation(state.session, ordering),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    response = {
      ...navigation,
      selectedBudgetId: other,
      orderedBudgetIds: [id],
    };
    await expect(
      state.adapter.readBudgetNavigation(state.session),
    ).rejects.toMatchObject({ code: "retry_later" });
    state.scope.clear();
  });
  it("invalidates an in-flight response after scope replacement and keeps the deferred native capability explicit", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const result = expect(
      state.adapter.mutateBudgetNavigation(state.session, selection),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    state.scope.clear();
    await result;
    pending.resolve(receipt);
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      scope,
      connection,
      transport: { execute },
    });
    await expect(adapter.readBudgetNavigation(session)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    await expect(
      adapter.mutateBudgetNavigation(session, selection),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("shared data adapter orchestration", () => {
  it("refuses excess mutations before dispatch and releases capacity after completion", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const calls = Array.from({ length: 4 }, () =>
      state.adapter.mutateBudget(state.session, command),
    );
    await expect(
      state.adapter.mutateBudget(state.session, command),
    ).rejects.toEqual(platformError("retry_later", id));
    expect(state.transport.execute).toHaveBeenCalledTimes(4);
    pending.resolve(result);
    expect(await Promise.all(calls)).toEqual(
      Array.from({ length: 4 }, () => result),
    );
    await expect(
      state.adapter.mutateBudget(state.session, command),
    ).resolves.toEqual(result);
  });

  it("releases cancelled reads even when the underlying effect settles late", async () => {
    const pending = deferred();
    const state = setup(async () => pending.promise);
    const controller = new AbortController();
    const calls = Array.from({ length: 4 }, () =>
      state.adapter.bootstrap(state.connection, { signal: controller.signal }),
    );
    const outcomes = Promise.all(
      calls.map((call) =>
        expect(call).rejects.toEqual(platformError("cancelled")),
      ),
    );
    await expect(state.adapter.bootstrap(state.connection)).rejects.toEqual(
      platformError("retry_later"),
    );
    controller.abort();
    await outcomes;
    state.transport.execute.mockResolvedValue(ready);
    await expect(state.adapter.bootstrap(state.connection)).resolves.toEqual(
      ready,
    );
    pending.resolve(ready);
    await Promise.resolve();
  });
  it("returns strictly validated committed receipts and bootstrap state with cleanup", async () => {
    vi.useFakeTimers();
    const { adapter, session, connection, transport } = setup();
    await expect(adapter.bootstrap(connection)).resolves.toEqual(ready);
    await expect(adapter.mutateBudget(session, command)).resolves.toEqual(
      result,
    );
    expect(
      transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual(["bootstrap", "budget.mutate"]);
    for (const [call] of transport.execute.mock.calls)
      expect(call.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves required bootstrap states and rejects a different mode", async () => {
    const required = {
      state: "membership-required",
      mode: "hosted",
      instanceId: id,
      userId: id,
    };
    const first = setup(async (call) => {
      call.dispatched();
      return required;
    });
    await expect(first.adapter.bootstrap(first.connection)).resolves.toEqual(
      required,
    );
    const second = setup(async (call) => {
      call.dispatched();
      return { ...ready, mode: "local" };
    });
    await expect(
      second.adapter.bootstrap(second.connection),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
  });

  it("refuses malformed requests, contexts and factory settings before effects", async () => {
    const { adapter, session, connection, scope, transport } = setup();
    await expect(
      adapter.mutateBudget(session, { ...command, requestId: "invalid" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    const forged = { ...command, actorId: other };
    await expect(adapter.mutateBudget(session, forged)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      adapter.mutateBudget({ ...session, userId: "invalid" }, command),
    ).rejects.toMatchObject({ code: "invalid_input", requestId: id });
    await expect(
      adapter.bootstrap({ ...connection, generation: 0 }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(() =>
      createDataAdapter({ connection, scope, transport, timeoutMs: 0 }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(() =>
      createDataAdapter({
        connection: { ...connection, generation: 0 },
        scope,
        transport,
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(transport.execute).not.toHaveBeenCalled();
  });

  it("isolates an old adapter even when new context values are passed to it", async () => {
    const { adapter, scope, transport } = setup();
    const next = scope.select({ connectionId: other, mode: "hosted" });
    const session = scope.bind(next, ready);
    await expect(adapter.mutateBudget(session, command)).rejects.toMatchObject({
      code: "cancelled",
      requestId: id,
    });
    expect(transport.execute).not.toHaveBeenCalled();
  });

  it("does not dispatch an already-cancelled operation", async () => {
    const { adapter, session, transport } = setup();
    const caller = new AbortController();
    caller.abort();
    await expect(
      adapter.mutateBudget(session, command, { signal: caller.signal }),
    ).rejects.toMatchObject({
      code: "cancelled",
      retryable: false,
      requestId: id,
    });
    expect(transport.execute).not.toHaveBeenCalled();
  });

  it("cancels before dispatch even if asynchronous credentials settle later", async () => {
    const pending = deferred();
    let writes = 0;
    const { adapter, session } = setup(async (call) => {
      await pending.promise;
      call.dispatched();
      writes++;
      return result;
    });
    const caller = new AbortController();
    const outcome = expect(
      adapter.mutateBudget(session, command, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled", requestId: id });
    caller.abort();
    await outcome;
    pending.resolve(null);
    await Promise.resolve();
    expect(writes).toBe(0);
  });

  it("does not report a dispatched mutation as rolled back on cancellation or instance switch", async () => {
    for (const switchScope of [false, true]) {
      const pending = deferred();
      const { adapter, session, scope } = setup(async (call) => {
        call.dispatched();
        return pending.promise;
      });
      const caller = new AbortController();
      const outcome = expect(
        adapter.mutateBudget(session, command, { signal: caller.signal }),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        retryable: false,
        requestId: id,
      });
      if (switchScope) scope.select({ connectionId: id, mode: "hosted" });
      else caller.abort();
      await outcome;
      pending.resolve(result);
      await Promise.resolve();
    }
  });

  it("distinguishes deadlines from caller cancellation and releases stalled work", async () => {
    vi.useFakeTimers();
    for (const mutation of [false, true])
      for (const dispatched of [false, true]) {
        const pending = deferred();
        const { adapter, connection, session, transport } = setup(
          async (call) => {
            if (dispatched) call.dispatched();
            return pending.promise;
          },
        );
        const operation = mutation
          ? adapter.mutateBudget(session, command)
          : adapter.bootstrap(connection);
        const outcome = expect(operation).rejects.toMatchObject({
          code:
            mutation && dispatched
              ? "transport_outcome_unknown"
              : "retry_later",
        });
        await vi.advanceTimersByTimeAsync(1000);
        await outcome;
        expect(transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        pending.reject(new Error("Synthetic late transport failure"));
        await Promise.resolve();
      }
  });

  it("sanitizes declared errors and owns request correlation", async () => {
    const first = setup(async (call) => {
      call.dispatched();
      throw platformError("version_conflict", other);
    });
    await expect(
      first.adapter.mutateBudget(first.session, command),
    ).rejects.toEqual(platformError("version_conflict", id));
    const second = setup(async (call) => {
      call.dispatched();
      throw { message: "private", code: "unrecognized", details: "private" };
    });
    await expect(
      second.adapter.mutateBudget(second.session, command),
    ).rejects.toEqual(platformError("transport_outcome_unknown", id));
  });

  it("rejects malformed or unrelated committed results and never retries them automatically", async () => {
    for (const reply of [
      null,
      { ...result, requestId: other },
      { ...result, private: "secret" },
      { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      const { adapter, session, transport } = setup(async (call) => {
        call.dispatched();
        return reply;
      });
      await expect(adapter.mutateBudget(session, command)).rejects.toEqual(
        platformError("transport_outcome_unknown", id),
      );
      expect(transport.execute).toHaveBeenCalledTimes(1);
    }
  });
});

const jobStatus = {
  id,
  scope: { kind: "personal", id },
  kind: "search.reindex",
  state: "queued",
  attempts: 0,
  maxAttempts: 5,
  nextRunAt: "2026-10-31T00:00:00.000Z",
  progressDone: 0,
  progressTotal: null,
  cancelRequestedAt: null,
  finishedAt: null,
  error: null,
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
  version: 1,
};
const jobCancellation = {
  requestId: id,
  job: {
    ...jobStatus,
    state: "cancelled",
    cancelRequestedAt: "2026-10-31T00:00:01.000Z",
    finishedAt: "2026-10-31T00:00:01.000Z",
    version: 2,
  },
};
const cancellationRequest = { jobId: id, requestId: id, expectedVersion: 1 };

describe("scoped user job capability", () => {
  it("validates mapped reads, cancellation receipts and authorized enqueue results", async () => {
    const receipt = {
      requestId: id,
      jobId: other,
      generation: 1,
      resource: "user_themes",
      language: "spanish",
    };
    const state = setup(async (call) => {
      call.dispatched();
      if (call.operation === "job.read") return jobStatus;
      if (call.operation === "job.mutate") return jobCancellation;
      return receipt;
    });
    await expect(
      state.adapter.jobs.read(state.session, { jobId: id }),
    ).resolves.toEqual(jobStatus);
    await expect(
      state.adapter.jobs.cancel(state.session, cancellationRequest),
    ).resolves.toEqual(jobCancellation);
    await expect(
      state.adapter.requestReindex(state.session, {
        requestId: id,
        scope: { kind: "personal" },
        resource: "user_themes",
        language: "es",
      }),
    ).resolves.toEqual(receipt);
    expect(
      state.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual(["job.read", "job.mutate", "search.mutate"]);
    state.scope.clear();
  });
  it("refuses malformed read requests before dispatch", async () => {
    const state = setup();
    await expect(
      state.adapter.jobs.read(state.session, { jobId: "invalid" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    state.scope.clear();
  });
  it("rejects another job's well-formed response and an uncorrelated cancellation receipt", async () => {
    for (const mutation of [false, true]) {
      const state = setup(async (call) => {
        call.dispatched();
        return mutation
          ? { ...jobCancellation, job: { ...jobCancellation.job, id: other } }
          : { ...jobStatus, id: other };
      });
      await expect(
        mutation
          ? state.adapter.jobs.cancel(state.session, cancellationRequest)
          : state.adapter.jobs.read(state.session, { jobId: id }),
      ).rejects.toMatchObject({
        code: mutation ? "transport_outcome_unknown" : "retry_later",
      });
      state.scope.clear();
    }
    const state = setup(async (call) => {
      call.dispatched();
      return { ...jobCancellation, requestId: other };
    });
    await expect(
      state.adapter.jobs.cancel(state.session, cancellationRequest),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    state.scope.clear();
  });
  it("does not confirm a cancelled scope from a late read or mutation response", async () => {
    for (const mutation of [false, true]) {
      const pending = deferred();
      const state = setup((call) => {
        call.dispatched();
        return pending.promise;
      });
      const result = mutation
        ? state.adapter.jobs.cancel(state.session, cancellationRequest)
        : state.adapter.jobs.read(state.session, { jobId: id });
      const refused = expect(result).rejects.toMatchObject({
        code: mutation ? "transport_outcome_unknown" : "cancelled",
      });
      state.scope.clear();
      pending.resolve(mutation ? jobCancellation : jobStatus);
      await refused;
    }
  });
  it("preserves an uncertain cancellation's request ID without automatic replay", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      throw new TypeError("Synthetic lost response");
    });
    await expect(
      state.adapter.jobs.cancel(state.session, cancellationRequest),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    expect(state.transport.execute).toHaveBeenCalledTimes(1);
    state.scope.clear();
  });
});

describe("authorized cursor adapter", () => {
  const request = { scope: { kind: "personal", id }, afterRevision: 0 };
  const window = {
    ...request,
    state: "changes",
    scopeRevision: 0,
    minimumRetainedRevision: 0,
    changes: [],
  };
  it("maps a strict scoped cursor and rejects caller identity before dispatch", async () => {
    const f = setup(async () => window);
    expect(await f.adapter.readChanges(f.session, request)).toEqual(window);
    expect(f.transport.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "changes.read",
        context: f.session,
        request,
      }),
    );
    await expect(
      f.adapter.readChanges(f.session, { ...request, actorId: other }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
    f.scope.clear();
  });
  it("refuses a valid response for another scope or cursor without replay", async () => {
    for (const response of [
      { ...window, scope: { kind: "budget", id } },
      { ...window, scope: { kind: "personal", id: other } },
      { ...window, afterRevision: 1, scopeRevision: 1 },
    ]) {
      const f = setup(async () => response);
      await expect(
        f.adapter.readChanges(f.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
      expect(f.transport.execute).toHaveBeenCalledTimes(1);
      f.scope.clear();
    }
  });
  it("invalidates an uncooperative cursor read after a group change", async () => {
    const held = deferred();
    const f = setup(async () => held.promise);
    const pending = expect(
      f.adapter.readChanges(f.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    f.scope.clear();
    await pending;
    held.resolve(window);
    expect(f.transport.execute).toHaveBeenCalledTimes(1);
  });
  it("times out a stalled cursor without leaving timers or consuming data capacity", async () => {
    vi.useFakeTimers();
    const f = setup(async () => new Promise(() => {}));
    const pending = expect(
      f.adapter.readChanges(f.session, request),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    f.transport.execute.mockResolvedValue(window);
    expect(await f.adapter.readChanges(f.session, request)).toEqual(window);
    f.scope.clear();
  });
});

describe("current-session welcome completion", () => {
  const command = { command: "onboarding.complete", requestId: id } as const;
  const receipt = {
    requestId: id,
    welcomeComplete: true,
    settingsVersion: 2,
    scopeRevision: 1,
  };
  it("validates input before dispatch and accepts only a correlated committed receipt", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      return receipt;
    });
    const excess = { ...command, budgetId: other };
    await expect(
      state.adapter.completeOnboarding(state.session, excess),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.completeOnboarding(state.session, command),
    ).resolves.toEqual(receipt);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "onboarding.mutate",
      request: command,
      context: state.session,
    });
    for (const value of [
      { ...receipt, requestId: other },
      { ...receipt, welcomeComplete: false },
      { ...receipt, settingsVersion: 0 },
    ]) {
      state.transport.execute.mockResolvedValueOnce(value);
      await expect(
        state.adapter.completeOnboarding(state.session, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    state.scope.clear();
    await expect(
      state.adapter.completeOnboarding(state.session, command),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("distinguishes cancellation before dispatch from an uncertain dispatched completion and refuses local calls", async () => {
    const pending = deferred();
    const state = setup(async (call) => {
      call.dispatched();
      return pending.promise;
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      state.adapter.completeOnboarding(state.session, command, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    const active = new AbortController();
    const outcome = expect(
      state.adapter.completeOnboarding(state.session, command, {
        signal: active.signal,
      }),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    active.abort();
    await outcome;
    pending.resolve(receipt);
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      connection,
      scope,
      transport: { execute },
    });
    await expect(
      adapter.completeOnboarding(session, command),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
    state.scope.clear();
  });
});

describe("current-user account timezone mutation", () => {
  const command = {
    command: "timezone.set",
    requestId: id,
    expectedVersion: 1,
    timezone: "Asia/Tokyo",
  } as const;
  const receipt = {
    requestId: id,
    userId: id,
    timezone: "Asia/Tokyo",
    settingsVersion: 2,
    scopeRevision: 1,
  };
  it("refuses client identity and confirms only the exact actor, choice and version", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      return receipt;
    });
    const excess = { ...command, userId: other };
    await expect(
      state.adapter.setTimezone(state.session, excess),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    await expect(
      state.adapter.setTimezone(state.session, command),
    ).resolves.toEqual(receipt);
    expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
      operation: "timezone.mutate",
      request: command,
      context: state.session,
    });
    for (const output of [
      { ...receipt, requestId: other },
      { ...receipt, userId: other },
      { ...receipt, timezone: "UTC" },
      { ...receipt, settingsVersion: 3 },
      { ...receipt, scopeRevision: 0 },
    ]) {
      state.transport.execute.mockResolvedValueOnce(output);
      await expect(
        state.adapter.setTimezone(state.session, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    state.scope.clear();
    await expect(
      state.adapter.setTimezone(state.session, command),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("retains exact intent after a dispatched lost response and rejects a retired session", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      throw Error("Synthetic lost response");
    });
    await expect(
      state.adapter.setTimezone(state.session, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    state.transport.execute.mockImplementationOnce(async (call) => {
      call.dispatched();
      return receipt;
    });
    await expect(
      state.adapter.setTimezone(state.session, command),
    ).resolves.toEqual(receipt);
    expect(
      state.transport.execute.mock.calls.map(([call]) => call.request),
    ).toEqual([command, command]);
    state.scope.clear();
    await expect(
      state.adapter.setTimezone(state.session, command),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.transport.execute).toHaveBeenCalledTimes(2);
  });
  it("distinguishes pre-dispatch cancellation and keeps the deferred native protocol unavailable", async () => {
    const state = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      state.adapter.setTimezone(state.session, command, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    state.scope.clear();
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id, mode: "local" });
    const session = scope.bind(connection, {
      ...ready,
      mode: "local",
      localRecoveryRequired: true,
    });
    const execute = vi.fn();
    const adapter = createDataAdapter({
      connection,
      scope,
      transport: { execute },
    });
    await expect(adapter.setTimezone(session, command)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(execute).not.toHaveBeenCalled();
    scope.clear();
  });
});

describe("scoped financial collection reads", () => {
  const request = { budgetId: id };
  const contents = {
    budgetId: id,
    permission: "view",
    scopeRevision: 3,
    items: [],
  };
  const cases = [
    ["listAccounts", "account.list"],
    ["listCategories", "category.list"],
    ["listFlows", "flow.list"],
  ] as const;
  it.each(cases)(
    "%s validates and correlates its complete collection",
    async (method, operation) => {
      let response: unknown = contents;
      const state = setup(async (call) => {
        call.dispatched();
        return response;
      });
      for (const invalid of [null, {}, { budgetId: id, userId: other }])
        await expect(
          state.adapter[method](state.session, invalid),
        ).rejects.toMatchObject({ code: "invalid_input" });
      expect(state.transport.execute).not.toHaveBeenCalled();
      await expect(
        state.adapter[method](state.session, request),
      ).resolves.toEqual(contents);
      expect(state.transport.execute.mock.calls[0]?.[0]).toMatchObject({
        operation,
        request,
      });
      for (const invalid of [
        { ...contents, budgetId: other },
        { ...contents, items: [{}] },
        { ...contents, permission: "administrator" },
        { ...contents, scopeRevision: -1 },
        { ...contents, actorId: other },
      ]) {
        response = invalid;
        await expect(
          state.adapter[method](state.session, request),
        ).rejects.toMatchObject({ code: "retry_later" });
      }
      state.scope.clear();
    },
  );
  it.each(cases)(
    "%s rejects late data after scope disposal",
    async (method) => {
      const pending = deferred();
      const state = setup(async (call) => {
        call.dispatched();
        return pending.promise;
      });
      const result = expect(
        state.adapter[method](state.session, request),
      ).rejects.toMatchObject({ code: "cancelled" });
      state.scope.clear();
      await result;
      pending.resolve(contents);
    },
  );
  it.each(cases)(
    "%s bounds slow reads, aborts them and releases the data slot",
    async (method) => {
      vi.useFakeTimers();
      const pending = deferred();
      let slow = true;
      const state = setup(async (call) => {
        call.dispatched();
        return slow ? pending.promise : contents;
      });
      const outcome = expect(
        state.adapter[method](state.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
      await vi.advanceTimersByTimeAsync(1000);
      await outcome;
      expect(state.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(
        true,
      );
      expect(vi.getTimerCount()).toBe(0);
      slow = false;
      await expect(
        state.adapter[method](state.session, request),
      ).resolves.toEqual(contents);
      pending.resolve(contents);
      state.scope.clear();
    },
  );
  it.each(cases)(
    "%s leaves deferred native reads unavailable before dispatch",
    async (method) => {
      const scope = createAdapterScope();
      const connection = scope.select({ connectionId: id, mode: "local" });
      const session = scope.bind(connection, {
        ...ready,
        mode: "local",
        localRecoveryRequired: true,
      });
      const execute = vi.fn();
      const adapter = createDataAdapter({
        scope,
        connection,
        transport: { execute },
      });
      await expect(adapter[method](session, request)).rejects.toMatchObject({
        code: "capability_unavailable",
      });
      expect(execute).not.toHaveBeenCalled();
      scope.clear();
    },
  );
});

describe("account receipt correlation", () => {
  const update = {
    command: "account.update" as const,
    requestId: id,
    budgetId: id,
    accountId: id,
    expectedVersion: 1,
    patch: { name: "Renamed" },
  };
  const account = {
    id,
    budgetId: id,
    name: "Renamed",
    description: null,
    iconName: null,
    type: "checking",
    sortOrder: "1",
    balance: 250,
    bankAccountId: null,
    lastModifiedBy: id,
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
    version: 2,
  };
  it("refuses unrelated account, budget, version or unapplied fields even with a matching request ID", async () => {
    let entity = account;
    const state = setup(async (call) => {
      call.dispatched();
      return {
        requestId: id,
        entities: [{ kind: "account", entity }],
        deleted: [],
        scopeRevision: 1,
      };
    });
    for (const patch of [
      { id: other },
      { budgetId: other },
      { version: 1 },
      { name: "Unchanged" },
    ]) {
      entity = { ...account, ...patch };
      await expect(
        state.adapter.mutateAccount(state.session, update),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    entity = account;
    await expect(
      state.adapter.mutateAccount(state.session, update),
    ).resolves.toMatchObject({ entities: [{ entity: account }] });
    state.scope.clear();
  });
});

describe("category receipt correlation", () => {
  const update = categoryCommandSchema.parse({
    command: "category.update" as const,
    requestId: id,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    patch: { name: "Renamed", parentId: other, type: "expense" },
  });
  const category = {
    id,
    budgetId: id,
    name: "Renamed",
    description: null,
    iconName: null,
    type: "expense",
    sortOrder: "1",
    parentId: other,
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
    version: 2,
  };
  it("refuses unrelated category, budget, version or unapplied fields even with a matching request ID", async () => {
    let entity: unknown = category;
    const state = setup(async (call) => {
      call.dispatched();
      return {
        requestId: id,
        entities: [{ kind: "category", entity }],
        deleted: [],
        scopeRevision: 1,
      };
    });
    for (const patch of [
      { id: other },
      { budgetId: other },
      { version: 1 },
      { name: "Unchanged" },
      { parentId: null },
      { type: "income" },
    ]) {
      entity = { ...category, ...patch };
      await expect(
        state.adapter.mutateCategory(state.session, update),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    entity = category;
    await expect(
      state.adapter.mutateCategory(state.session, update),
    ).resolves.toMatchObject({ entities: [{ entity: category }] });
    state.scope.clear();
  });
});

it("validates category deletion tombstones before accepting the committed mutation", async () => {
  const command = categoryCommandSchema.parse({
    command: "category.delete",
    requestId: id,
    budgetId: id,
    categoryId: other,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const valid = {
    requestId: id,
    scopeRevision: 5,
    entities: [],
    deleted: [{ kind: "category", id: other, budgetId: id, version: 2 }],
  };
  let reply: unknown = valid;
  const state = setup(async (call) => {
    call.dispatched();
    return reply;
  });
  for (const response of [
    { ...valid, scopeRevision: 4 },
    { ...valid, deleted: [] },
    { ...valid, deleted: [{ ...valid.deleted[0], id }] },
    { ...valid, deleted: [{ ...valid.deleted[0], budgetId: other }] },
    { ...valid, deleted: [{ ...valid.deleted[0], version: 1 }] },
  ]) {
    reply = response;
    await expect(
      state.adapter.mutateCategory(state.session, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
  }
  reply = valid;
  await expect(
    state.adapter.mutateCategory(state.session, command),
  ).resolves.toEqual(valid);
  state.scope.clear();
});

describe("flow aggregate receipt correlation", () => {
  const timing = {
    kind: "one-time",
    oneTimeDate: "2024-02-29",
    endDate: null,
    startingPosition: 1,
  };
  const schedule = {
    id: other,
    budgetId: id,
    flowId: id,
    amount: 123,
    kind: "one-time",
    oneTimeDate: "2024-02-29",
    startDate: null,
    intervalEvery: null,
    endDate: null,
    startingPosition: 1,
    weekdays: [],
    monthDays: [],
    resolvedPositions: [],
    deletedPositions: [],
    createdAt: "2026-11-06T00:00:00.000Z",
    updatedAt: "2026-11-06T00:00:00.000Z",
    version: 1,
  };
  const flow = {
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
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
    version: 1,
    schedules: [schedule],
  };
  it.each(["create", "update"] as const)(
    "keeps %s uncertain for foreign, stale, unapplied or malformed aggregate replies",
    async (action) => {
      const command = flowCommandSchema.parse(
        action === "create"
          ? {
              command: "flow.create",
              requestId: id,
              budgetId: id,
              input: {
                name: "Synthetic flow",
                accountId: id,
                categoryId: id,
                schedules: [{ amount: 123, timing }],
              },
            }
          : {
              command: "flow.update",
              requestId: id,
              budgetId: id,
              flowId: id,
              expectedVersion: 1,
              patch: {
                name: "Synthetic flow",
                schedules: [{ id: other, amount: 123, timing }],
              },
            },
      );
      const saved = { ...flow, version: action === "create" ? 1 : 2 };
      const receipt = {
        requestId: id,
        scopeRevision: 1,
        entities: [{ kind: "flow", entity: saved }],
        deleted: [],
      };
      let response: unknown = receipt;
      const state = setup(async (call) => {
        call.dispatched();
        return response;
      });
      for (const entity of [
        {
          ...saved,
          budgetId: other,
          schedules: [{ ...schedule, budgetId: other }],
        },
        { ...saved, version: action === "create" ? 2 : 1 },
        { ...saved, name: "Unapplied" },
        { ...saved, schedules: [] },
        { ...saved, schedules: [{ ...schedule, amount: 124 }] },
        { ...saved, schedules: [{ ...schedule, oneTimeDate: "2024-03-01" }] },
        { ...saved, schedules: [schedule, schedule] },
      ]) {
        response = { ...receipt, entities: [{ kind: "flow", entity }] };
        await expect(
          state.adapter.mutateFlow(state.session, command),
        ).rejects.toMatchObject({
          code: "transport_outcome_unknown",
          requestId: id,
        });
      }
      response = { ...receipt, requestId: other };
      await expect(
        state.adapter.mutateFlow(state.session, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
      response = receipt;
      await expect(
        state.adapter.mutateFlow(state.session, command),
      ).resolves.toEqual(receipt);
      state.scope.clear();
    },
  );
});

describe("resolution transition receipt correlation", () => {
  function resolutionFixture(action: ResolutionCommand["command"]) {
    const source = populatedOccurrenceSnapshot();
    const flow = source.flows[0]!;
    const schedule = flow.schedules[0]!;
    const account = source.accounts[0]!;
    const category = source.categories[0]!;
    const target = {
      requestId: id,
      budgetId: source.budgetId,
      flowId: flow.id,
      scheduleId: schedule.id,
      position: 1,
      expectedFlowVersion: action === "occurrence.unresolve" ? 2 : 1,
    };
    const command = resolutionCommandSchema.parse({
      ...target,
      command: action,
      ...(action === "occurrence.resolve" ? { paidDate: "2026-01-01" } : {}),
      ...(action === "occurrence.unresolve"
        ? { historyId: other, expectedVersion: 1, reverseBalance: true }
        : {}),
    });
    const history = {
      id: other,
      budgetId: source.budgetId,
      flowId: flow.id,
      scheduleId: schedule.id,
      position: 1,
      status: action === "occurrence.skip" ? "deleted" : "resolved",
      dueDate: "2026-01-01",
      payOnDate: "2026-01-01",
      paidDate: action === "occurrence.skip" ? null : "2026-01-01",
      name: flow.name,
      description: null,
      amount: -100,
      budgetedAmount: 100,
      accountId: account.id,
      categoryId: category.id,
      transferToAccountId: null,
      accountSnapshot: {
        id: account.id,
        name: account.name,
        type: account.type,
        iconName: account.iconName,
      },
      categorySnapshot: {
        id: category.id,
        name: category.name,
        type: category.type,
        iconName: category.iconName,
        parent: null,
        paletteIndex: null,
      },
      transferSnapshot: null,
      scheduleSnapshot: {
        id: schedule.id,
        flowId: flow.id,
        amount: schedule.amount,
        timing: scheduleEntityToProjection(schedule).timing,
      },
      changeId: null,
      trackActuals: false,
      transactionIds: [],
      createdAt: flow.createdAt,
      updatedAt: flow.createdAt,
      version: 1,
    };
    const result = resolutionMutationResultSchema.parse({
      requestId: command.requestId,
      scopeRevision: 8,
      entities: [
        {
          kind: "flow",
          entity: {
            ...flow,
            version: target.expectedFlowVersion + 1,
            schedules: [
              {
                ...schedule,
                version: target.expectedFlowVersion + 1,
                resolvedPositions: action === "occurrence.resolve" ? [1] : [],
                deletedPositions: action === "occurrence.skip" ? [1] : [],
              },
            ],
          },
        },
        ...(action === "occurrence.unresolve"
          ? []
          : [{ kind: "history", entity: history }]),
        ...(action === "occurrence.skip"
          ? []
          : [
              {
                kind: "account",
                entity: {
                  ...account,
                  balance: action === "occurrence.unresolve" ? 1000 : 900,
                  version: action === "occurrence.unresolve" ? 3 : 2,
                },
              },
            ]),
      ],
      deleted:
        action === "occurrence.unresolve"
          ? [{ kind: "history", id: other, version: 2 }]
          : [],
    });
    return { command, result };
  }
  it.each([
    "occurrence.resolve",
    "occurrence.skip",
    "occurrence.unresolve",
  ] as const)(
    "keeps mismatched %s uncertain and accepts its exact replay",
    async (action) => {
      const data = resolutionFixture(action);
      let response: unknown = data.result;
      const state = setup(async (call) => {
        call.dispatched();
        expect(call.operation).toBe("resolution.mutate");
        return response;
      });
      await expect(
        state.adapter.mutateResolution(state.session, {
          ...data.command,
          position: 0,
        }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(state.transport.execute).not.toHaveBeenCalled();
      await expect(
        state.adapter.mutateResolution(state.session, data.command),
      ).resolves.toEqual(data.result);
      const stale = structuredClone(data.result);
      stale.entities.find((entry) => entry.kind === "flow")!.entity.version--;
      for (const invalid of [
        stale,
        { ...data.result, requestId: other },
        { ...data.result, entities: [] },
      ]) {
        response = invalid;
        await expect(
          state.adapter.mutateResolution(state.session, data.command),
        ).rejects.toMatchObject({
          code: "transport_outcome_unknown",
          requestId: data.command.requestId,
        });
      }
      response = data.result;
      await expect(
        state.adapter.mutateResolution(state.session, data.command),
      ).resolves.toEqual(data.result);
      state.scope.clear();
    },
  );
});

describe("correlated manual transaction replies", () => {
  const initial = populatedOccurrenceSnapshot();
  const flow = initial.flows[0]!;
  const schedule = flow.schedules[0]!;
  const account = initial.accounts[0]!;
  const payment = transactionEntitySchema.parse({
    id: "00000000-0000-4000-8000-000000000080",
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
    date: "2026-01-01",
    amount: 25,
    description: null,
    source: "manual",
    sourceIdentity: null,
    receiptId: null,
    historyId: null,
    balanceState: "applied",
    createdAt: flow.createdAt,
    updatedAt: flow.updatedAt,
    version: 1,
  });
  const target = {
    requestId: id,
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
    expectedFlowVersion: 1,
  };
  const command = transactionCommandSchema.parse({
    ...target,
    command: "transaction.create",
    input: { date: payment.date, amount: payment.amount },
  });
  if (command.command !== "transaction.create")
    throw new Error("Synthetic transaction create fixture");
  function receipt() {
    return transactionMutationResultSchema.parse({
      requestId: id,
      scopeRevision: 5,
      deleted: [],
      entities: [
        { kind: "flow", entity: { ...flow, version: 2 } },
        { kind: "transaction", entity: payment },
        { kind: "account", entity: { ...account, balance: 975, version: 2 } },
      ],
    });
  }
  it("dispatches strict input and accepts actual create, update and delete transitions", async () => {
    let response: unknown = receipt();
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    await expect(
      state.adapter.mutateTransaction(state.session, command),
    ).resolves.toEqual(response);
    expect(state.transport.execute.mock.calls[0]![0]).toMatchObject({
      operation: "transaction.mutate",
      request: { ...command, input: { ...command.input, description: null } },
    });
    const update = transactionCommandSchema.parse({
      ...target,
      command: "transaction.update",
      transactionId: payment.id,
      expectedVersion: 1,
      patch: { description: "" },
    });
    response = {
      ...receipt(),
      entities: receipt()
        .entities.filter((entry) => entry.kind !== "account")
        .map((entry) =>
          entry.kind === "transaction"
            ? {
                ...entry,
                entity: { ...entry.entity, version: 2, description: "" },
              }
            : entry,
        ),
    };
    await expect(
      state.adapter.mutateTransaction(state.session, update),
    ).resolves.toEqual(response);
    response = {
      ...receipt(),
      entities: receipt().entities.filter(
        (entry) => entry.kind !== "transaction",
      ),
      deleted: [{ kind: "transaction", id: payment.id, version: 2 }],
    };
    await expect(
      state.adapter.mutateTransaction(state.session, {
        ...target,
        command: "transaction.delete",
        transactionId: payment.id,
        expectedVersion: 1,
      }),
    ).resolves.toEqual(response);
    state.scope.clear();
  });
  it("keeps mismatched committed replies uncertain and releases every request slot for exact retry", async () => {
    let response: unknown = receipt();
    const state = setup(async (call) => {
      call.dispatched();
      return response;
    });
    const original = receipt();
    for (const patch of [
      { amount: 26 },
      { date: "2026-01-02" },
      { description: "Synthetic foreign" },
      { version: 2 },
      { position: 2 },
      { source: "receipt" },
      { receiptId: other },
      { sourceIdentity: other },
      { historyId: other },
      { balanceState: "deferred" },
    ]) {
      response = {
        ...original,
        entities: original.entities.map((entry) =>
          entry.kind === "transaction"
            ? { ...entry, entity: { ...entry.entity, ...patch } }
            : entry,
        ),
      };
      await expect(
        state.adapter.mutateTransaction(state.session, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    response = {
      ...original,
      entities: original.entities.filter((entry) => entry.kind !== "account"),
    };
    await expect(
      state.adapter.mutateTransaction(state.session, command),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    response = original;
    await expect(
      state.adapter.mutateTransaction(state.session, command),
    ).resolves.toEqual(original);
    expect(
      state.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
    state.scope.clear();
  });
  it("refuses forged commands before dispatch", async () => {
    const state = setup(async () => receipt());
    const forged = {
      ...command,
      input: { ...command.input, source: "manual" },
    };
    await expect(
      state.adapter.mutateTransaction(state.session, forged),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    state.scope.clear();
  });
});
