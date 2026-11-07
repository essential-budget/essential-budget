import { expect, expectTypeOf, it, vi } from "vitest";
import {
  flowCommandSchema,
  type FlowEntity,
  type FlowCommand,
  type AccountCommand,
  type CategoryCommand,
  type FlowListResult,
  type FlowMutationResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  createFlowCollection,
  type FlowCollection,
} from "../src/flow-collection.js";
import type { AccountCollection } from "../src/account-collection.js";
import type { CategoryCollection } from "../src/category-collection.js";
import { createBrowserFlowJournal } from "../src/flow-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const entity: FlowEntity = {
  id,
  budgetId: id,
  name: "Cash",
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
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  version: 1,
};

const initial: FlowListResult = {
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
const command = flowCommandSchema.parse({
  command: "flow.update",
  requestId: other,
  budgetId: id,
  flowId: id,
  expectedVersion: 1,
  patch: { name: "Renamed" },
});
const receipt: FlowMutationResult = {
  requestId: other,
  entities: [
    { kind: "flow", entity: { ...entity, name: "Renamed", version: 2 } },
  ],
  deleted: [],
  scopeRevision: 5,
};
function fixture(
  options: {
    storage?: Storage;
    items?: FlowEntity[];
    lifetime?: AbortController;
    permission?: FlowListResult["permission"];
  } = {},
) {
  const storage = options.storage ?? memoryStorage();
  const lifetime = options.lifetime ?? new AbortController();
  const journal = createBrowserFlowJournal(
    storage,
    { instance: id, user: id },
    id,
  );
  const read = deferredAuth<FlowListResult>();
  const write = deferredAuth<FlowMutationResult>();
  const data = {
    listFlows: vi.fn<DataAdapter["listFlows"]>(() => read.promise),
    mutateFlow: vi.fn<DataAdapter["mutateFlow"]>(() => write.promise),
  };
  const store = createFlowCollection({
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
  expect(f.data.mutateFlow).not.toHaveBeenCalled();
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
  expect(f.data.mutateFlow).toHaveBeenCalledOnce();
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
  f.data.listFlows.mockResolvedValue({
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
  f.data.listFlows.mockResolvedValue({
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
  expect(f.data.listFlows).toHaveBeenCalledWith(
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
  expect(reloaded.data.mutateFlow).toHaveBeenCalledWith(
    context,
    command,
    expect.anything(),
  );
  expect(reloaded.store.getSnapshot().rows).toEqual([]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});
it("rolls back only the rejected layer while unrelated flow writes complete", async () => {
  const f = fixture();
  const rejected = deferredAuth<FlowMutationResult>();
  f.data.mutateFlow.mockImplementation((_context, raw) =>
    flowCommandSchema.parse(raw).requestId === other
      ? rejected.promise
      : f.write.promise,
  );
  const first = f.store.mutate(command);
  const firstFailure = expect(first).rejects.toMatchObject({
    code: "version_conflict",
  });
  const secondCommand = flowCommandSchema.parse({
    command: "flow.create",
    requestId: third,
    budgetId: id,
    input: { name: "Savings", accountId: id, categoryId: id },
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
        kind: "flow",
        entity: {
          ...entity,
          id: third,
          name: "Savings",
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
          { kind: "flow", entity: { ...entity, id: third, version: 2 } },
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
    f.data.listFlows.mockResolvedValue({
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
  const uncertain = flowCommandSchema.parse({
    command: "flow.create",
    requestId: third,
    budgetId: id,
    input: { name: "Unconfirmed", accountId: id, categoryId: id },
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
  f.data.listFlows.mockResolvedValue({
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
  expect(f.data.mutateFlow).not.toHaveBeenCalled();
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
  await vi.waitFor(() => expect(f.data.mutateFlow).toHaveBeenCalledOnce());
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
  let reentered: Promise<FlowMutationResult> | undefined;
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
  f.data.mutateFlow.mockResolvedValue(receipt);
  await f.store.retry(other);
  expect(f.store.getSnapshot().pending).toEqual([]);
  expect(f.data.mutateFlow).toHaveBeenCalledTimes(2);
  f.store.dispose();
});

it("preserves each public collection's exact operation discriminator", () => {
  expectTypeOf<
    ReturnType<AccountCollection["getSnapshot"]>["pending"][number]["operation"]
  >().toEqualTypeOf<AccountCommand["command"]>();
  expectTypeOf<
    ReturnType<
      CategoryCollection["getSnapshot"]
    >["pending"][number]["operation"]
  >().toEqualTypeOf<CategoryCommand["command"]>();
  expectTypeOf<
    ReturnType<FlowCollection["getSnapshot"]>["pending"][number]["operation"]
  >().toEqualTypeOf<FlowCommand["command"]>();
});

it("holds complete flow ordering against concurrent mutations and publishes the entire confirmed receipt", async () => {
  const second = { ...entity, id: third, name: "Second", sortOrder: "2" };
  const f = fixture({ items: [entity, second] });
  const reorder = flowCommandSchema.parse({
    command: "flow.reorder",
    requestId: other,
    budgetId: id,
    order: [
      { flowId: third, expectedVersion: 1 },
      { flowId: id, expectedVersion: 1 },
    ],
  });
  const operation = f.store.mutate(reorder);
  expect(f.store.mutate(reorder)).toBe(operation);
  expect(f.journal.read()).toEqual([reorder]);
  expect(
    f.store
      .getSnapshot()
      .rows.map((row) => [row.id, row.sortOrder, row.pending]),
  ).toEqual([
    [third, "1", "saving"],
    [id, "2", "saving"],
  ]);
  await expect(
    f.store.mutate({ ...command, requestId: third }),
  ).rejects.toMatchObject({ code: "retry_later" });
  await expect(
    f.store.mutate({
      command: "flow.create",
      requestId: third,
      budgetId: id,
      input: { name: "New", accountId: id, categoryId: id },
    }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.write.resolve({
    ...receipt,
    entities: [
      { kind: "flow", entity: { ...second, version: 2, sortOrder: "1" } },
      { kind: "flow", entity: { ...entity, version: 2, sortOrder: "2" } },
    ],
  });
  await operation;
  expect(
    f.store
      .getSnapshot()
      .confirmed.map((row) => [row.id, row.version, row.sortOrder]),
  ).toEqual([
    [third, 2, "1"],
    [id, 2, "2"],
  ]);
  expect(f.store.getSnapshot().pending).toEqual([]);
  expect(f.journal.read()).toEqual([]);
  f.store.dispose();
});
it("recovers an exact uncertain order after reload without reviving optimism or regressing a newer read", async () => {
  const second = { ...entity, id: third, name: "Second", sortOrder: "2" };
  const reorder = flowCommandSchema.parse({
    command: "flow.reorder",
    requestId: other,
    budgetId: id,
    order: [
      { flowId: third, expectedVersion: 1 },
      { flowId: id, expectedVersion: 1 },
    ],
  });
  const f = fixture({ items: [entity, second] });
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(f.store.mutate(reorder)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.store.getSnapshot().rows.map((row) => row.pending)).toEqual([
    "uncertain",
    "uncertain",
  ]);
  f.store.dispose();
  const recovered = fixture({ storage: f.storage, items: [entity, second] });
  expect(
    recovered.store.getSnapshot().rows.map((row) => [row.id, row.pending]),
  ).toEqual([
    [id, null],
    [third, null],
  ]);
  const newer = {
    ...initial,
    scopeRevision: 6,
    items: [
      { ...entity, version: 3, name: "Current", sortOrder: "2" },
      { ...second, version: 2, sortOrder: "1" },
    ],
  };
  recovered.read.resolve(newer);
  await recovered.store.refresh();
  const retry = recovered.store.retry(other);
  recovered.write.resolve({
    ...receipt,
    entities: [
      { kind: "flow", entity: { ...second, version: 2, sortOrder: "1" } },
      { kind: "flow", entity: { ...entity, version: 2, sortOrder: "2" } },
    ],
  });
  await retry;
  expect(recovered.data.mutateFlow).toHaveBeenCalledWith(
    context,
    reorder,
    expect.anything(),
  );
  expect(
    recovered.store.getSnapshot().confirmed.find((row) => row.id === id),
  ).toMatchObject({ name: "Current", version: 3 });
  expect(recovered.journal.read()).toEqual([]);
  recovered.store.dispose();
});
it("rejects incomplete order receipts as uncertain and refuses ordering while a flow edit is pending", async () => {
  const reorder = flowCommandSchema.parse({
    command: "flow.reorder",
    requestId: third,
    budgetId: id,
    order: [{ flowId: id, expectedVersion: 1 }],
  });
  const f = fixture();
  const edit = f.store.mutate(command);
  await expect(f.store.mutate(reorder)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.write.resolve(receipt);
  await edit;
  f.store.dispose();
  const uncertain = fixture();
  const complete = flowCommandSchema.parse({
    ...reorder,
    requestId: other,
    order: [
      { flowId: id, expectedVersion: 1 },
      { flowId: third, expectedVersion: 1 },
    ],
  });
  uncertain.write.resolve(receipt);
  await expect(uncertain.store.mutate(complete)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(uncertain.journal.read()).toEqual([complete]);
  expect(uncertain.store.getSnapshot().confirmed[0]!.version).toBe(1);
  uncertain.store.dispose();
});

it("journals flow deletion, hides only its target and restores the confirmed row after refusal", async () => {
  const f = fixture();
  const remove = flowCommandSchema.parse({
    command: "flow.delete",
    requestId: other,
    budgetId: id,
    flowId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const saving = f.store.mutate(remove);
  expect(f.store.getSnapshot().rows).toEqual([]);
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  expect(f.journal.read()).toEqual([remove]);
  await expect(
    f.store.mutate({ ...command, requestId: third, flowId: third }),
  ).rejects.toMatchObject({ code: "retry_later" });
  f.write.reject(platformError("version_conflict"));
  await expect(saving).rejects.toMatchObject({ code: "version_conflict" });
  expect(f.store.getSnapshot().rows).toMatchObject([entity]);
  expect(f.journal.read()).toEqual([]);
  f.store.dispose();
});
it("replays an uncertain deletion after a new collection lifetime without restoring a removed flow", async () => {
  const f = fixture();
  const remove = flowCommandSchema.parse({
    command: "flow.delete",
    requestId: other,
    budgetId: id,
    flowId: id,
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
    deleted: [{ kind: "flow", id, budgetId: id, version: 2 }],
    scopeRevision: 5,
  });
  await retry;
  expect(recovered.data.mutateFlow).toHaveBeenCalledWith(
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
it("keeps a deletion uncertain when the transport returns another flow's tombstone", async () => {
  const f = fixture();
  const remove = flowCommandSchema.parse({
    command: "flow.delete",
    requestId: other,
    budgetId: id,
    flowId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const saving = f.store.mutate(remove);
  f.write.resolve({
    requestId: other,
    entities: [],
    deleted: [{ kind: "flow", id: third, budgetId: id, version: 2 }],
    scopeRevision: 5,
  });
  await expect(saving).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  expect(f.journal.read()).toEqual([remove]);
  expect(f.store.getSnapshot().pending).toMatchObject([
    { requestId: other, operation: "flow.delete", status: "uncertain" },
  ]);
  f.store.dispose();
});

it("recovers the exact reviewed schedule removal after reload with the child already absent", async () => {
  const used: FlowEntity = {
    ...entity,
    schedules: [
      {
        id: third,
        budgetId: id,
        flowId: id,
        amount: 125,
        kind: "one-time",
        oneTimeDate: "2026-11-06",
        startDate: null,
        intervalEvery: null,
        endDate: null,
        startingPosition: 1,
        weekdays: [],
        monthDays: [],
        resolvedPositions: [1],
        deletedPositions: [],
        version: 1,
        createdAt: entity.createdAt,
        updatedAt: entity.updatedAt,
      },
    ],
  };
  const reviewed = flowCommandSchema.parse({
    ...command,
    patch: { name: "Renamed", schedules: [] },
    scheduleRemovals: {
      expectedScopeRevision: 4,
      schedules: [{ scheduleId: third, expectedVersion: 1 }],
    },
  });
  const f = fixture({ items: [used] });
  const pending = f.store.mutate(reviewed);
  expect(f.journal.read()).toEqual([reviewed]);
  f.write.reject(platformError("transport_outcome_unknown"));
  await expect(pending).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.store.dispose();
  const reloaded = fixture({ storage: f.storage, items: [used] });
  reloaded.read.resolve({
    ...initial,
    items: [receipt.entities[0]!.entity],
    scopeRevision: 5,
  });
  await reloaded.store.refresh();
  expect(reloaded.store.getSnapshot().confirmed[0]!.schedules).toEqual([]);
  const retry = reloaded.store.retry(other);
  reloaded.write.resolve(receipt);
  await retry;
  expect(reloaded.data.mutateFlow).toHaveBeenCalledExactlyOnceWith(
    context,
    reviewed,
    { signal: expect.any(AbortSignal) },
  );
  expect(reloaded.data.mutateFlow.mock.calls[0]?.[2]?.signal?.aborted).toBe(
    true,
  );
  expect(reloaded.store.getSnapshot().confirmed[0]!.schedules).toEqual([]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});
