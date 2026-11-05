import { describe, expect, it, vi } from "vitest";
import {
  budgetCommandSchema,
  budgetEntitySchema,
  type BudgetListResult,
  type BudgetMutationResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";
import { createBudgetCollection } from "../src/budget-collection.js";
import { deferredAuth } from "./browser-auth-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const nextRequestId = "00000000-0000-4000-8000-000000000003";
const context: SessionContext = {
  connectionId: id,
  instanceId: id,
  userId: id,
  generation: 1,
  mode: "hosted",
};
const entity = budgetEntitySchema.parse({
  id,
  name: "Original",
  currency: "USD",
  permission: "owner",
  version: 1,
  receiptsFirst: false,
  shareDetailsVisibleToAll: false,
  sharingMode: "personal",
  isAiGenerated: false,
  themeId: null,
  iconSetId: null,
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
});
const initial = [
  {
    id,
    name: "Original",
    currency: "USD",
    permission: "owner" as const,
    version: 1,
  },
];
const rename = budgetCommandSchema.parse({
  command: "budget.update",
  requestId,
  budgetId: id,
  expectedVersion: 1,
  patch: { name: "Renamed" },
});
const receipt: BudgetMutationResult = {
  requestId,
  scopeRevision: 50,
  entities: [
    { kind: "budget", entity: { ...entity, name: "Renamed", version: 2 } },
  ],
  deleted: [],
};
function fixture() {
  const lifetime = new AbortController();
  const read = deferredAuth<BudgetListResult>();
  const write = deferredAuth<BudgetMutationResult>();
  const data = {
    listBudgets: vi.fn<DataAdapter["listBudgets"]>(() => read.promise),
    mutateBudget: vi.fn<DataAdapter["mutateBudget"]>(() => write.promise),
  };
  const store = createBudgetCollection({
    context,
    lifetime: lifetime.signal,
    data,
    initial,
    scopeRevision: 4,
  });
  return { store, lifetime, read, write, data };
}
describe("scoped budget collection", () => {
  it("hydrates without a fallback request, deduplicates reads, and records genuine read failures", async () => {
    const { store, data, read } = fixture();
    expect(store.getSnapshot().rows[0]?.name).toBe("Original");
    expect(data.listBudgets).not.toHaveBeenCalled();
    const operation = store.refresh();
    expect(store.refresh()).toBe(operation);
    expect(store.getSnapshot().refreshing).toBe(true);
    read.reject(new Error("private endpoint detail"));
    await expect(operation).rejects.toMatchObject({ code: "retry_later" });
    expect(store.getSnapshot()).toMatchObject({
      refreshing: false,
      error: { code: "retry_later" },
    });
    data.listBudgets.mockResolvedValue({ scopeRevision: 5, budgets: [] });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ rows: [], error: null });
  });
  it("applies optimism immediately, coalesces identical submissions, and confirms from the committed receipt", async () => {
    const { store, write, data } = fixture();
    const operation = store.mutate(rename);
    expect(store.mutate(rename)).toBe(operation);
    expect(store.getSnapshot().rows[0]).toMatchObject({
      name: "Renamed",
      version: 1,
      pending: "saving",
    });
    await expect(
      store.mutate({ ...rename, patch: { name: "Changed" } }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      store.mutate({ ...rename, requestId: nextRequestId }),
    ).rejects.toMatchObject({ code: "retry_later" });
    write.resolve(receipt);
    await operation;
    expect(data.mutateBudget).toHaveBeenCalledOnce();
    expect(store.getSnapshot().rows[0]).toMatchObject({
      name: "Renamed",
      version: 2,
      pending: null,
    });
    expect(store.getSnapshot().pending).toEqual([]);
  });
  it("does not apply a stale read over a mutation or compare budget revisions with personal revisions", async () => {
    const { store, read, write, data } = fixture();
    const reading = store.refresh();
    const mutation = store.mutate(rename);
    write.resolve(receipt);
    await mutation;
    read.resolve({ scopeRevision: 6, budgets: [] });
    await reading;
    expect(store.getSnapshot().rows[0]?.version).toBe(2);
    data.listBudgets.mockResolvedValue({
      scopeRevision: 7,
      budgets: [{ ...entity, name: "Renamed", version: 2, permission: "view" }],
    });
    await store.refresh();
    expect(store.getSnapshot().rows[0]?.permission).toBe("view");
    data.listBudgets.mockResolvedValue({ scopeRevision: 6, budgets: [] });
    await store.refresh();
    expect(store.getSnapshot().rows).toHaveLength(1);
  });
  it("rolls back definite rejection and preserves uncertain work for an explicit same-ID retry", async () => {
    const { store, write, data } = fixture();
    const first = store.mutate(rename);
    write.reject(platformError("version_conflict"));
    await expect(first).rejects.toMatchObject({ code: "version_conflict" });
    expect(store.getSnapshot().rows[0]?.name).toBe("Original");
    data.mutateBudget.mockRejectedValue(new Error("lost response"));
    await expect(store.mutate(rename)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(store.getSnapshot().rows[0]).toMatchObject({
      name: "Renamed",
      pending: "uncertain",
    });
    data.listBudgets.mockResolvedValue({ scopeRevision: 5, budgets: [] });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ rows: [], scopeRevision: 5 });
    expect(store.getSnapshot().pending[0]?.status).toBe("uncertain");
    await expect(store.mutate(rename)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(data.mutateBudget).toHaveBeenCalledTimes(2);
    data.mutateBudget.mockResolvedValue(receipt);
    const retry = store.retry(requestId);
    expect(store.retry(requestId)).toBe(retry);
    await retry;
    expect(
      data.mutateBudget.mock.calls.every(
        (call) => call[1]?.requestId === requestId,
      ),
    ).toBe(true);
    expect(store.getSnapshot().rows[0]?.pending).toBeNull();
  });
  it("replaces a provisional create and keeps a committed delete hidden from stale receipts", async () => {
    const { store, data } = fixture();
    const create = budgetCommandSchema.parse({
      command: "budget.create",
      requestId,
      input: { name: "Created", currency: "JPY" },
    });
    data.mutateBudget.mockResolvedValue({
      ...receipt,
      entities: [
        {
          kind: "budget",
          entity: {
            ...entity,
            id: nextRequestId,
            name: "Created",
            currency: "JPY",
          },
        },
      ],
    });
    const operation = store.mutate(create);
    expect(store.getSnapshot().rows[1]?.id).toBe(`pending:${requestId}`);
    await operation;
    expect(store.getSnapshot().rows[1]?.id).toBe(nextRequestId);
    const deletion = {
      command: "budget.delete",
      requestId: nextRequestId,
      budgetId: id,
      expectedVersion: 1,
    };
    data.mutateBudget.mockResolvedValue({
      requestId: nextRequestId,
      scopeRevision: 51,
      entities: [],
      deleted: [{ kind: "budget", id, version: 2 }],
    });
    const deleting = store.mutate(deletion);
    expect(store.getSnapshot().rows.some((row) => row.id === id)).toBe(false);
    await deleting;
    data.listBudgets.mockResolvedValue({ scopeRevision: 5, budgets: [entity] });
    await store.refresh();
    expect(store.getSnapshot().rows).toEqual([]);
  });
  it("rejects mismatched receipts as uncertain and closes all old state before late effects", async () => {
    const { store, data, lifetime } = fixture();
    data.mutateBudget.mockResolvedValue({
      ...receipt,
      requestId: nextRequestId,
    });
    await expect(store.mutate(rename)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const slow = deferredAuth<BudgetMutationResult>();
    data.mutateBudget.mockReturnValue(slow.promise);
    const operation = store.retry(requestId);
    const failed = expect(operation).rejects.toMatchObject({
      code: "cancelled",
    });
    await Promise.resolve();
    await Promise.resolve();
    lifetime.abort();
    expect(store.getSnapshot()).toMatchObject({
      rows: [],
      pending: [],
      refreshing: false,
    });
    await failed;
    slow.resolve(receipt);
    await Promise.resolve();
    expect(store.getSnapshot().rows).toEqual([]);
    await expect(store.refresh()).rejects.toMatchObject({ code: "cancelled" });
    await expect(store.mutate(rename)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(store.retry(requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("rejects invalid input without publishing optimism and supports notification cleanup", async () => {
    const { store, write } = fixture();
    const notify = vi.fn();
    const unsubscribe = store.subscribe(notify);
    await expect(store.mutate({})).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(store.retry(requestId)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(notify).not.toHaveBeenCalled();
    let nested: Promise<BudgetMutationResult> | undefined;
    const stop = store.subscribe(() => {
      if (store.getSnapshot().pending[0]?.status === "saving")
        nested = store.mutate(rename);
    });
    const operation = store.mutate(rename);
    expect(nested).toBe(operation);
    unsubscribe();
    stop();
    write.resolve(receipt);
    await operation;
    expect(notify).toHaveBeenCalledOnce();
    store.dispose();
    store.dispose();
    store.subscribe(notify)();
  });
});

it("persists before dispatch and recovers the same operation after reload without duplicating optimistic rows", async () => {
  const entries = new Map<string, unknown>();
  const journal = {
    read: () =>
      [...entries.values()].map((value) => budgetCommandSchema.parse(value)),
    put: vi.fn((command: unknown) => {
      const parsed = budgetCommandSchema.parse(command);
      entries.set(parsed.requestId, parsed);
    }),
    remove: vi.fn((requestId: string) => {
      entries.delete(requestId);
    }),
  };
  const first = fixture();
  const store = createBudgetCollection({
    context,
    lifetime: first.lifetime.signal,
    data: first.data,
    initial,
    scopeRevision: 4,
    journal,
  });
  const operation = store.mutate(rename);
  expect(journal.put).toHaveBeenCalledOnce();
  expect(first.data.mutateBudget).not.toHaveBeenCalled();
  first.write.reject(platformError("transport_outcome_unknown"));
  await expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  store.dispose();
  const second = fixture();
  second.data.mutateBudget.mockResolvedValue(receipt);
  const restored = createBudgetCollection({
    context,
    lifetime: second.lifetime.signal,
    data: second.data,
    initial: [{ ...initial[0]!, name: "Later confirmed edit", version: 3 }],
    scopeRevision: 5,
    journal,
  });
  expect(restored.getSnapshot().rows).toHaveLength(1);
  expect(restored.getSnapshot().pending[0]?.status).toBe("uncertain");
  expect(second.data.mutateBudget).not.toHaveBeenCalled();
  second.data.mutateBudget.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(restored.retry(requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(restored.getSnapshot().rows[0]).toMatchObject({
    name: "Later confirmed edit",
    version: 3,
    pending: null,
  });
  await restored.retry(requestId);
  expect(second.data.mutateBudget.mock.calls[0]?.[1]).toEqual(rename);
  expect(entries.size).toBe(0);
});
it("blocks dispatch on damaged recovery storage and preserves committed success if journal cleanup fails", async () => {
  const source = fixture();
  const journal = { read: vi.fn(() => []), put: vi.fn(), remove: vi.fn() };
  journal.read.mockImplementationOnce(() => {
    throw new Error("storage blocked");
  });
  const store = createBudgetCollection({
    context,
    lifetime: source.lifetime.signal,
    data: source.data,
    initial,
    scopeRevision: 4,
    journal,
  });
  expect(store.getSnapshot().recoveryError).toBe(true);
  await expect(store.mutate(rename)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(source.data.mutateBudget).not.toHaveBeenCalled();
  store.recover();
  journal.put.mockImplementationOnce(() => {
    throw new Error("storage full");
  });
  await expect(store.mutate(rename)).rejects.toMatchObject({
    code: "retry_later",
  });
  store.recover();
  journal.remove.mockImplementationOnce(() => {
    throw new Error("storage blocked");
  });
  source.write.resolve(receipt);
  await expect(store.mutate(rename)).resolves.toEqual(receipt);
  expect(store.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
  });
  expect(store.getSnapshot().rows[0]?.version).toBe(2);
  store.recover();
  expect(store.getSnapshot().recoveryError).toBe(false);
});

it("recovers a selected sample after a lost reply and preserves newer bootstrap data on replay", async () => {
  const selected = budgetCommandSchema.parse({
    command: "budget.sample",
    requestId,
    input: {
      name: "Sample",
      currency: "BHD",
      language: "es",
      startDate: "2028-02-29",
    },
  });
  const created = {
    ...entity,
    id: nextRequestId,
    name: "Sample",
    currency: "BHD",
  };
  const committed: BudgetMutationResult = {
    requestId,
    scopeRevision: 76,
    entities: [{ kind: "budget", entity: created }],
    deleted: [],
  };
  const entries = new Map<string, unknown>();
  const journal = {
    read: () =>
      [...entries.values()].map((value) => budgetCommandSchema.parse(value)),
    put: (input: unknown) => {
      const value = budgetCommandSchema.parse(input);
      entries.set(value.requestId, value);
    },
    remove: (key: string) => {
      entries.delete(key);
    },
  };
  const first = fixture();
  const store = createBudgetCollection({
    context,
    lifetime: first.lifetime.signal,
    data: first.data,
    initial: [],
    scopeRevision: 0,
    journal,
  });
  const operation = store.mutate(selected);
  expect(store.getSnapshot().rows).toMatchObject([
    { name: "Sample", currency: "BHD", pending: "saving" },
  ]);
  first.write.reject(platformError("transport_outcome_unknown"));
  await expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(entries.get(requestId)).toEqual(selected);
  store.dispose();
  const second = fixture();
  const refreshed = {
    id: created.id,
    name: "Later owner edit",
    currency: created.currency,
    permission: created.permission,
    version: 2,
  };
  const reloaded = createBudgetCollection({
    context,
    lifetime: second.lifetime.signal,
    data: second.data,
    initial: [refreshed],
    scopeRevision: 2,
    journal,
  });
  expect(second.data.mutateBudget).not.toHaveBeenCalled();
  expect(reloaded.getSnapshot().pending).toMatchObject([
    { operation: "budget.sample", requestId, status: "uncertain" },
  ]);
  second.data.mutateBudget.mockResolvedValue(committed);
  await expect(reloaded.retry(requestId)).resolves.toEqual(committed);
  expect(second.data.mutateBudget.mock.calls[0]?.[1]).toEqual(selected);
  expect(entries.size).toBe(0);
  expect(reloaded.getSnapshot().rows).toHaveLength(1);
  expect(reloaded.getSnapshot().rows[0]).toMatchObject({
    id: nextRequestId,
    name: "Later owner edit",
    version: 2,
    pending: null,
  });
  reloaded.dispose();
});

it("exposes only confirmed full details and clears them with the session", async () => {
  const { store, read, write, lifetime } = fixture();
  expect(store.getSnapshot().details).toEqual({});
  const reading = store.refresh();
  read.resolve({
    scopeRevision: 4,
    budgets: [{ ...entity, receiptsFirst: true, themeId: nextRequestId }],
  });
  await reading;
  const original = store.getSnapshot().details[id];
  expect(original).toMatchObject({
    name: "Original",
    receiptsFirst: true,
    themeId: nextRequestId,
  });
  const saving = store.mutate(rename);
  expect(store.getSnapshot().rows[0]?.name).toBe("Renamed");
  expect(store.getSnapshot().details[id]).toBe(original);
  write.resolve(receipt);
  await saving;
  expect(store.getSnapshot().details[id]).toEqual(receipt.entities[0]?.entity);
  lifetime.abort();
  expect(store.getSnapshot().details).toEqual({});
});

it("retires a historical receipt and refreshes its missing grouping without replaying the write", async () => {
  const { store, data, write, read } = fixture();
  const { sharingMode, ...legacy } = entity;
  expect(sharingMode).toBe("personal");
  const historical = {
    ...receipt,
    entities: [
      {
        kind: "budget" as const,
        entity: { ...legacy, version: 2, name: "Legacy rename" },
      },
    ],
  };
  const pending = store.mutate(rename);
  write.resolve(historical);
  expect(await pending).toEqual(historical);
  expect(store.getSnapshot().details[id]).toBeUndefined();
  await vi.waitFor(() => expect(data.listBudgets).toHaveBeenCalledTimes(1));
  read.resolve({
    scopeRevision: 5,
    budgets: [
      { ...entity, version: 2, sharingMode: "shared", name: "Legacy rename" },
    ],
  });
  await vi.waitFor(() =>
    expect(store.getSnapshot().details[id]?.sharingMode).toBe("shared"),
  );
  expect(data.mutateBudget).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot().pending).toEqual([]);
  store.dispose();
});

it("keeps a committed historical mutation successful when its follow-up read fails", async () => {
  const { store, data, write, read } = fixture();
  const { sharingMode, ...legacy } = entity;
  expect(sharingMode).toBe("personal");
  const historical = {
    ...receipt,
    entities: [{ kind: "budget" as const, entity: { ...legacy, version: 2 } }],
  };
  const pending = store.mutate(rename);
  write.resolve(historical);
  expect(await pending).toEqual(historical);
  read.reject(platformError("retry_later"));
  await vi.waitFor(() =>
    expect(store.getSnapshot().error?.code).toBe("retry_later"),
  );
  expect(data.mutateBudget).toHaveBeenCalledTimes(1);
  expect(data.listBudgets).toHaveBeenCalledTimes(1);
  store.dispose();
});

it("waits out a stale in-flight read before refreshing a historical receipt's details", async () => {
  const { store, data, write, read } = fixture();
  const { sharingMode, ...legacy } = entity;
  expect(sharingMode).toBe("personal");
  const earlier = store.refresh();
  await vi.waitFor(() => expect(data.listBudgets).toHaveBeenCalledTimes(1));
  const mutation = store.mutate(rename);
  write.resolve({
    ...receipt,
    entities: [{ kind: "budget", entity: { ...legacy, version: 2 } }],
  });
  await mutation;
  data.listBudgets.mockResolvedValue({
    scopeRevision: 6,
    budgets: [{ ...entity, version: 2, sharingMode: "shared" }],
  });
  read.resolve({ scopeRevision: 5, budgets: [entity] });
  await earlier;
  await vi.waitFor(() =>
    expect(store.getSnapshot().details[id]?.sharingMode).toBe("shared"),
  );
  expect(data.listBudgets).toHaveBeenCalledTimes(2);
  expect(data.mutateBudget).toHaveBeenCalledTimes(1);
  store.dispose();
});
