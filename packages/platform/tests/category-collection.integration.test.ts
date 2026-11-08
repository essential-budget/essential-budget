import { expect, it, vi } from "vitest";
import {
  categoryCommandSchema,
  type CategoryEntity,
  type CategoryListResult,
  type CategoryMutationResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createCategoryCollection } from "../src/category-collection.js";
import { createBrowserCategoryJournal } from "../src/category-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const entity: CategoryEntity = {
  id,
  budgetId: id,
  name: "Cash",
  description: null,
  iconName: null,
  type: "expense",
  sortOrder: "1",
  parentId: null,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  version: 1,
};
const initial: CategoryListResult = {
  budgetId: id,
  permission: "owner",
  scopeRevision: 4,
  items: [entity],
};
const context: SessionContext = {
  connectionId: id,
  instanceId: id,
  userId: id,
  generation: 1,
  mode: "hosted",
};
const command = categoryCommandSchema.parse({
  command: "category.update",
  requestId: other,
  budgetId: id,
  categoryId: id,
  expectedVersion: 1,
  patch: { name: "Renamed" },
});
const receipt: CategoryMutationResult = {
  requestId: other,
  entities: [
    { kind: "category", entity: { ...entity, name: "Renamed", version: 2 } },
  ],
  deleted: [],
  scopeRevision: 5,
};
function fixture(
  options: {
    storage?: Storage;
    lifetime?: AbortController;
    permission?: CategoryListResult["permission"];
    items?: CategoryListResult["items"];
  } = {},
) {
  const storage = options.storage ?? memoryStorage();
  const lifetime = options.lifetime ?? new AbortController();
  const journal = createBrowserCategoryJournal(
    storage,
    { instance: id, user: id },
    id,
  );
  const read = deferredAuth<CategoryListResult>();
  const write = deferredAuth<CategoryMutationResult>();
  const data = {
    listCategories: vi.fn<DataAdapter["listCategories"]>(() => read.promise),
    mutateCategory: vi.fn<DataAdapter["mutateCategory"]>(() => write.promise),
  };
  const store = createCategoryCollection({
    context,
    lifetime: lifetime.signal,
    data,
    initial: {
      ...initial,
      items: options.items ?? initial.items,
      permission: options.permission ?? "owner",
    },
    journal,
  });
  return { storage, lifetime, journal, read, write, data, store };
}
it("journals before dispatch, coalesces identical writes and publishes only committed versions", async () => {
  const f = fixture();
  const operation = f.store.mutate(command);
  expect(f.journal.read()).toEqual([command]);
  expect(f.data.mutateCategory).not.toHaveBeenCalled();
  expect(f.store.mutate(command)).toBe(operation);
  expect(f.store.retry(other)).toBe(operation);
  expect(f.store.getSnapshot().rows[0]).toMatchObject({
    name: "Renamed",
    version: 1,
    pending: "saving",
  });
  await expect(
    f.store.mutate({ ...command, patch: { name: "Different" } }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.store.mutate({ ...command, requestId: third }),
  ).rejects.toMatchObject({ code: "retry_later" });
  await expect(f.store.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  f.write.resolve(receipt);
  await operation;
  expect(f.data.mutateCategory).toHaveBeenCalledOnce();
  expect(f.store.getSnapshot()).toMatchObject({
    scopeRevision: 4,
    latestRevision: 5,
    pending: [],
  });
  expect(f.store.getSnapshot().rows[0]).toMatchObject({
    name: "Renamed",
    version: 2,
    pending: null,
  });
  expect(f.journal.read()).toEqual([]);
  f.lifetime.abort();
});
it("coalesces scoped reads and fences stale generations and lower revisions", async () => {
  const f = fixture();
  const reading = f.store.refresh();
  expect(f.store.refresh()).toBe(reading);
  const writing = f.store.mutate(command);
  f.write.resolve(receipt);
  await writing;
  f.read.resolve({ ...initial, items: [], scopeRevision: 6 });
  await reading;
  expect(f.store.getSnapshot().rows).toHaveLength(1);
  f.data.listCategories.mockResolvedValue({
    ...initial,
    scopeRevision: 4,
    items: [],
  });
  await f.store.refresh();
  expect(f.store.getSnapshot()).toMatchObject({
    scopeRevision: 4,
    latestRevision: 5,
    readGeneration: 0,
  });
  f.data.listCategories.mockResolvedValue({
    ...initial,
    scopeRevision: 6,
    items: [],
  });
  await f.store.refresh();
  expect(f.store.getSnapshot()).toMatchObject({
    rows: [],
    scopeRevision: 6,
    latestRevision: 6,
    readGeneration: 1,
    refreshing: false,
  });
  expect(f.data.listCategories).toHaveBeenCalledWith(
    context,
    { budgetId: id },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  f.store.dispose();
});
it("retains unknown writes across reload, suppresses recovered optimism and replays the exact request", async () => {
  const f = fixture();
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.store.getSnapshot().rows[0]).toMatchObject({
    name: "Renamed",
    pending: "uncertain",
  });
  await expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.store.dispose();
  const reloaded = fixture({ storage: f.storage });
  expect(reloaded.store.getSnapshot().rows[0]).toMatchObject({
    name: "Cash",
    pending: null,
  });
  expect(reloaded.store.getSnapshot().pending[0]).toMatchObject({
    requestId: other,
    status: "uncertain",
  });
  reloaded.read.resolve({ ...initial, items: [], scopeRevision: 6 });
  await reloaded.store.refresh();
  const retry = reloaded.store.retry(other);
  reloaded.write.resolve(receipt);
  await retry;
  expect(reloaded.data.mutateCategory).toHaveBeenCalledWith(
    context,
    command,
    expect.anything(),
  );
  expect(reloaded.store.getSnapshot().rows).toEqual([]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});
it("rolls back only the rejected layer while unrelated category writes complete", async () => {
  const f = fixture();
  const rejected = deferredAuth<CategoryMutationResult>();
  f.data.mutateCategory.mockImplementation((_context, raw) =>
    categoryCommandSchema.parse(raw).requestId === other
      ? rejected.promise
      : f.write.promise,
  );
  const first = f.store.mutate(command);
  const firstFailure = expect(first).rejects.toMatchObject({
    code: "version_conflict",
  });
  const secondCommand = categoryCommandSchema.parse({
    command: "category.create",
    requestId: third,
    budgetId: id,
    input: { name: "Savings", type: "income" },
  });
  const second = f.store.mutate(secondCommand);
  rejected.reject(platformError("version_conflict"));
  await firstFailure;
  expect(f.store.getSnapshot().rows[0]?.name).toBe("Cash");
  expect(f.store.getSnapshot().pending).toHaveLength(1);
  f.write.resolve({
    ...receipt,
    requestId: third,
    scopeRevision: 6,
    entities: [
      {
        kind: "category",
        entity: {
          ...entity,
          id: third,
          name: "Savings",
          type: "income",
          sortOrder: "2",
        },
      },
    ],
  });
  await second;
  expect(f.store.getSnapshot().rows.map((row) => row.name)).toEqual([
    "Cash",
    "Savings",
  ]);
  expect(f.journal.read()).toEqual([]);
  f.store.dispose();
});
it("treats unmatched receipts and arbitrary transport errors as uncertain without confirming them", async () => {
  for (const response of [receipt, new Error("private transport detail")]) {
    const f = fixture();
    if (response instanceof Error) f.write.reject(response);
    else
      f.write.resolve({
        ...response,
        entities: [
          { kind: "category", entity: { ...entity, id: third, version: 2 } },
        ],
      });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.store.getSnapshot().confirmed).toEqual([entity]);
    expect(f.journal.read()).toEqual([command]);
    f.store.dispose();
  }
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "clears financial data after %s and requires a successful read to restore access",
  async (code) => {
    const f = fixture();
    f.read.reject(platformError(code));
    await expect(f.store.refresh()).rejects.toMatchObject({ code });
    expect(f.store.getSnapshot()).toMatchObject({
      permission: null,
      rows: [],
      confirmed: [],
      error: { code },
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "denied",
    });
    f.data.listCategories.mockResolvedValue({
      ...initial,
      permission: "view",
      scopeRevision: 5,
    });
    await f.store.refresh();
    expect(f.store.getSnapshot()).toMatchObject({
      permission: "view",
      error: null,
      confirmed: [entity],
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "denied",
    });
    f.store.dispose();
  },
);
it("clears rows on write denial and keeps unrelated uncertain recovery entries without optimism", async () => {
  const f = fixture();
  const uncertain = categoryCommandSchema.parse({
    command: "category.create",
    requestId: third,
    budgetId: id,
    input: { name: "Unconfirmed", type: "expense" },
  });
  f.journal.put(uncertain);
  f.store.recover();
  f.write.reject(platformError("denied"));
  await expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "denied",
  });
  expect(f.store.getSnapshot()).toMatchObject({
    rows: [],
    permission: null,
    pending: [{ requestId: third, status: "uncertain" }],
  });
  expect(f.journal.read()).toEqual([uncertain]);
  f.store.dispose();
});
it("keeps read failures distinct from denial and sanitizes malformed or foreign collections", async () => {
  const f = fixture();
  f.read.reject(new Error("private failure"));
  await expect(f.store.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.store.getSnapshot()).toMatchObject({
    permission: "owner",
    confirmed: [entity],
    error: { code: "retry_later" },
  });
  f.data.listCategories.mockResolvedValue({
    ...initial,
    budgetId: third,
    items: [],
  });
  await expect(f.store.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  f.store.dispose();
});
it("fails closed on journal persistence and cleanup errors, then explicitly recovers", async () => {
  const f = fixture();
  const put = vi.spyOn(f.journal, "put").mockImplementation(() => {
    throw new Error("storage full");
  });
  await expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.data.mutateCategory).not.toHaveBeenCalled();
  expect(f.store.getSnapshot().recoveryError).toBe(true);
  await expect(f.store.retry(other)).rejects.toMatchObject({
    code: "retry_later",
  });
  put.mockRestore();
  f.store.recover();
  const remove = vi.spyOn(f.journal, "remove").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  f.write.resolve(receipt);
  await f.store.mutate(command);
  expect(f.store.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
  });
  expect(f.store.getSnapshot().rows[0]?.version).toBe(2);
  await expect(
    f.store.mutate({ ...command, requestId: third }),
  ).rejects.toMatchObject({ code: "retry_later" });
  remove.mockRestore();
  f.store.recover();
  expect(f.store.getSnapshot().recoveryError).toBe(false);
  expect(f.journal.read()).toEqual([]);
  await expect(f.store.retry(other)).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(f.store.mutate({})).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(
    f.store.mutate({ ...command, budgetId: third }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  f.store.dispose();
});
it("rejects corrupt, foreign or contradictory recovered commands without silently dropping them", async () => {
  const f = fixture();
  const read = vi.spyOn(f.journal, "read");
  for (const values of [
    [{ ...command, budgetId: third }],
    [command, { ...command, patch: { name: "Contradiction" } }],
  ]) {
    read.mockReturnValue(values);
    f.store.recover();
    expect(f.store.getSnapshot().recoveryError).toBe(true);
  }
  read.mockRestore();
  f.store.recover();
  expect(f.store.getSnapshot().pending).toHaveLength(1);
  f.store.dispose();
});
it("cancels readers and writers at lifetime end, retains durable requests and ignores late results", async () => {
  const f = fixture();
  const changed = vi.fn();
  f.store.subscribe(changed);
  const reading = expect(f.store.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  const writing = expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.data.mutateCategory).toHaveBeenCalledOnce());
  f.lifetime.abort();
  await Promise.all([reading, writing]);
  const calls = changed.mock.calls.length;
  f.read.resolve(initial);
  f.write.resolve(receipt);
  await Promise.resolve();
  expect(f.store.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
    confirmed: [],
    pending: [],
    permission: null,
  });
  expect(f.journal.read()).toEqual([command]);
  expect(changed).toHaveBeenCalledTimes(calls);
  await expect(f.store.refresh()).rejects.toMatchObject({ code: "cancelled" });
  await expect(f.store.mutate(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect(f.store.retry(other)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(() => f.store.recover()).toThrow();
  f.store.subscribe(changed)();
  f.store.dispose();
  const lifetime = new AbortController();
  lifetime.abort();
  const closed = fixture({ lifetime });
  expect(closed.store.getSnapshot()).toMatchObject({ closed: true, rows: [] });
});
it("installs write promises before notification and allows explicit retry after uncertain publication", async () => {
  const f = fixture();
  let reentered: Promise<CategoryMutationResult> | undefined;
  const stop = f.store.subscribe(() => {
    if (f.store.getSnapshot().pending[0]?.status === "saving")
      reentered = f.store.mutate(command);
  });
  const first = f.store.mutate(command);
  expect(reentered).toBe(first);
  stop();
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(first).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.data.mutateCategory.mockResolvedValue(receipt);
  await f.store.retry(other);
  expect(f.store.getSnapshot().pending).toEqual([]);
  expect(f.data.mutateCategory).toHaveBeenCalledTimes(2);
  f.store.dispose();
});

it("locks every reviewed child during an atomic editor save and restores exact multirow replay", async () => {
  const child = {
    ...entity,
    id: other,
    name: "Child",
    parentId: id,
    sortOrder: "2",
  };
  const edit = categoryCommandSchema.parse({
    command: "category.edit",
    requestId: third,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    input: {
      name: "Edited parent",
      description: null,
      iconName: null,
      parentId: null,
      type: "income",
    },
    children: [{ categoryId: other, expectedVersion: 1 }],
  });
  const f = fixture({ items: [entity, child] });
  const operation = f.store.mutate(edit);
  expect(
    f.store
      .getSnapshot()
      .rows.map((row) => [row.type, row.version, row.pending]),
  ).toEqual([
    ["income", 1, "saving"],
    ["income", 1, "saving"],
  ]);
  await expect(
    f.store.mutate({ ...command, categoryId: other }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.store.dispose();
  const reloaded = fixture({ storage: f.storage, items: [entity, child] });
  expect(reloaded.store.getSnapshot().rows.map((row) => row.type)).toEqual([
    "expense",
    "expense",
  ]);
  await expect(
    reloaded.store.mutate({ ...command, categoryId: other }),
  ).rejects.toMatchObject({ code: "retry_later" });
  const replay = reloaded.store.retry(third);
  reloaded.write.resolve({
    requestId: third,
    scopeRevision: 5,
    deleted: [],
    entities: [
      {
        kind: "category",
        entity: {
          ...entity,
          name: "Edited parent",
          type: "income",
          version: 2,
        },
      },
      { kind: "category", entity: { ...child, type: "income", version: 2 } },
    ],
  });
  await replay;
  expect(reloaded.data.mutateCategory).toHaveBeenCalledWith(
    context,
    edit,
    expect.anything(),
  );
  expect(
    reloaded.store
      .getSnapshot()
      .rows.map((row) => [row.type, row.version, row.pending]),
  ).toEqual([
    ["income", 2, null],
    ["income", 2, null],
  ]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});

it("refuses a root editor while one of its reviewed children is already saving", async () => {
  const child = { ...entity, id: other, name: "Child", parentId: id };
  const f = fixture({ items: [entity, child] });
  const saving = f.store.mutate({ ...command, categoryId: other });
  await expect(
    f.store.mutate({
      command: "category.edit",
      requestId: third,
      budgetId: id,
      categoryId: id,
      expectedVersion: 1,
      input: {
        name: "Edited",
        type: "income",
        parentId: null,
        iconName: null,
        description: null,
      },
      children: [{ categoryId: other, expectedVersion: 1 }],
    }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.write.resolve({
    ...receipt,
    entities: [
      { kind: "category", entity: { ...child, name: "Renamed", version: 2 } },
    ],
  });
  await saving;
  expect(f.store.getSnapshot().rows.find((row) => row.id === id)?.type).toBe(
    "expense",
  );
  f.store.dispose();
});

it("recovers a complete reordered tree after uncertain delivery without replaying stale optimism", async () => {
  const child = {
    ...entity,
    id: other,
    name: "Child",
    parentId: id,
    sortOrder: "2",
  };
  const order = categoryCommandSchema.parse({
    command: "category.reorder",
    requestId: third,
    budgetId: id,
    categoryId: other,
    type: "expense",
    order: [
      { categoryId: other, expectedVersion: 1, parentId: null },
      { categoryId: id, expectedVersion: 1, parentId: null },
    ],
  });
  const items = [entity, child];
  const f = fixture({ items });
  const operation = f.store.mutate(order);
  expect(
    f.store
      .getSnapshot()
      .rows.map((row) => [
        row.id,
        row.parentId,
        row.sortOrder,
        row.version,
        row.pending,
      ]),
  ).toEqual([
    [other, null, "1", 1, "saving"],
    [id, null, "2", 1, "saving"],
  ]);
  for (const competing of [
    command,
    {
      command: "category.create",
      requestId: id,
      budgetId: id,
      input: { name: "New", type: "expense" },
    },
  ])
    await expect(f.store.mutate(competing)).rejects.toMatchObject({
      code: "retry_later",
    });
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.journal.read()).toEqual([order]);
  f.store.dispose();
  const committed: CategoryMutationResult = {
    requestId: third,
    scopeRevision: 5,
    deleted: [],
    entities: [
      {
        kind: "category",
        entity: { ...child, parentId: null, sortOrder: "1", version: 2 },
      },
      { kind: "category", entity: { ...entity, sortOrder: "2", version: 2 } },
    ],
  };
  const reloaded = fixture({ storage: f.storage, items });
  expect(
    reloaded.store
      .getSnapshot()
      .rows.map((row) => [row.id, row.parentId, row.sortOrder, row.pending]),
  ).toEqual([
    [id, null, "1", null],
    [other, id, "2", null],
  ]);
  reloaded.read.resolve({
    ...initial,
    scopeRevision: 5,
    items: committed.entities.map((row) => row.entity),
  });
  await reloaded.store.refresh();
  const replay = reloaded.store.retry(third);
  reloaded.write.resolve(committed);
  await replay;
  expect(reloaded.data.mutateCategory).toHaveBeenCalledWith(
    context,
    order,
    expect.anything(),
  );
  expect(
    reloaded.store
      .getSnapshot()
      .rows.map((row) => [
        row.id,
        row.parentId,
        row.sortOrder,
        row.version,
        row.pending,
      ]),
  ).toEqual([
    [other, null, "1", 2, null],
    [id, null, "2", 2, null],
  ]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});

it("blocks ordering during an existing save and rejects incomplete ordering receipts", async () => {
  const order = {
    command: "category.reorder",
    requestId: third,
    budgetId: id,
    categoryId: id,
    type: "expense",
    order: [{ categoryId: id, expectedVersion: 1, parentId: null }],
  };
  const f = fixture();
  const saving = f.store.mutate(command);
  await expect(f.store.mutate(order)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.write.resolve(receipt);
  await saving;
  f.store.dispose();
  const malformed = fixture();
  const operation = malformed.store.mutate(order);
  malformed.write.resolve({ ...receipt, requestId: third, entities: [] });
  await expect(operation).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(malformed.journal.read()).toEqual([order]);
  expect(malformed.store.getSnapshot().rows[0]).toMatchObject({
    version: 1,
    pending: "uncertain",
  });
  malformed.store.dispose();
});

it("journals category deletion, hides only its target and restores the confirmed row after refusal", async () => {
  const f = fixture();
  const remove = categoryCommandSchema.parse({
    command: "category.delete",
    requestId: other,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const saving = f.store.mutate(remove);
  expect(f.store.getSnapshot().rows).toEqual([]);
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  expect(f.journal.read()).toEqual([remove]);
  await expect(
    f.store.mutate({ ...command, requestId: third, categoryId: third }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.write.reject(platformError("version_conflict"));
  await expect(saving).rejects.toMatchObject({ code: "version_conflict" });
  expect(f.store.getSnapshot().rows).toMatchObject([entity]);
  expect(f.journal.read()).toEqual([]);
  f.store.dispose();
});
it("replays an uncertain deletion after a new collection lifetime without restoring a removed category", async () => {
  const f = fixture();
  const remove = categoryCommandSchema.parse({
    command: "category.delete",
    requestId: other,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const saving = f.store.mutate(remove);
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(saving).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.store.dispose();
  const recovered = fixture({ storage: f.storage, items: [] });
  expect(recovered.store.getSnapshot().rows).toEqual([]);
  const retry = recovered.store.retry(other);
  recovered.write.resolve({
    requestId: other,
    entities: [],
    deleted: [{ kind: "category", id, budgetId: id, version: 2 }],
    scopeRevision: 5,
  });
  await retry;
  expect(recovered.data.mutateCategory).toHaveBeenCalledWith(
    context,
    remove,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(recovered.store.getSnapshot()).toMatchObject({
    rows: [],
    confirmed: [],
    pending: [],
    latestRevision: 5,
  });
  expect(recovered.journal.read()).toEqual([]);
  recovered.store.dispose();
});
it("keeps a deletion uncertain when the transport returns another category's tombstone", async () => {
  const f = fixture();
  const remove = categoryCommandSchema.parse({
    command: "category.delete",
    requestId: other,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const saving = f.store.mutate(remove);
  f.write.resolve({
    requestId: other,
    entities: [],
    deleted: [{ kind: "category", id: third, budgetId: id, version: 2 }],
    scopeRevision: 5,
  });
  await expect(saving).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  expect(f.journal.read()).toEqual([remove]);
  expect(f.store.getSnapshot().pending).toMatchObject([
    { requestId: other, operation: "category.delete", status: "uncertain" },
  ]);
  f.store.dispose();
});
