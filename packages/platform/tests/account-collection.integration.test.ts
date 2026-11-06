import { expect, it, vi } from "vitest";
import {
  accountCommandSchema,
  type AccountEntity,
  type AccountListResult,
  type AccountMutationResult,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAccountCollection } from "../src/account-collection.js";
import { createBrowserAccountJournal } from "../src/account-journal.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const entity: AccountEntity = {
  id,
  budgetId: id,
  name: "Cash",
  description: null,
  iconName: null,
  type: "checking",
  sortOrder: "1",
  balance: 250,
  bankAccountId: null,
  lastModifiedBy: id,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  version: 1,
};
const initial: AccountListResult = {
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
const command = accountCommandSchema.parse({
  command: "account.update",
  requestId: other,
  budgetId: id,
  accountId: id,
  expectedVersion: 1,
  patch: { name: "Renamed" },
});
const receipt: AccountMutationResult = {
  requestId: other,
  entities: [
    { kind: "account", entity: { ...entity, name: "Renamed", version: 2 } },
  ],
  deleted: [],
  scopeRevision: 5,
};
function fixture(
  options: {
    storage?: Storage;
    lifetime?: AbortController;
    permission?: AccountListResult["permission"];
  } = {},
) {
  const storage = options.storage ?? memoryStorage();
  const lifetime = options.lifetime ?? new AbortController();
  const journal = createBrowserAccountJournal(
    storage,
    { instance: id, user: id },
    id,
  );
  const read = deferredAuth<AccountListResult>();
  const write = deferredAuth<AccountMutationResult>();
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(() => read.promise),
    mutateAccount: vi.fn<DataAdapter["mutateAccount"]>(() => write.promise),
  };
  const store = createAccountCollection({
    context,
    lifetime: lifetime.signal,
    data,
    initial: { ...initial, permission: options.permission ?? "owner" },
    journal,
  });
  return { storage, lifetime, journal, read, write, data, store };
}
it("journals before dispatch, coalesces identical writes and publishes only committed versions", async () => {
  const f = fixture();
  const operation = f.store.mutate(command);
  expect(f.journal.read()).toEqual([command]);
  expect(f.data.mutateAccount).not.toHaveBeenCalled();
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
  expect(f.data.mutateAccount).toHaveBeenCalledOnce();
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
  f.data.listAccounts.mockResolvedValue({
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
  f.data.listAccounts.mockResolvedValue({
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
  expect(f.data.listAccounts).toHaveBeenCalledWith(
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
  expect(reloaded.data.mutateAccount).toHaveBeenCalledWith(
    context,
    command,
    expect.anything(),
  );
  expect(reloaded.store.getSnapshot().rows).toEqual([]);
  expect(reloaded.journal.read()).toEqual([]);
  reloaded.store.dispose();
});
it("rolls back only the rejected layer while unrelated account writes complete", async () => {
  const f = fixture();
  const rejected = deferredAuth<AccountMutationResult>();
  f.data.mutateAccount.mockImplementation((_context, raw) =>
    accountCommandSchema.parse(raw).requestId === other
      ? rejected.promise
      : f.write.promise,
  );
  const first = f.store.mutate(command);
  const firstFailure = expect(first).rejects.toMatchObject({
    code: "version_conflict",
  });
  const secondCommand = accountCommandSchema.parse({
    command: "account.create",
    requestId: third,
    budgetId: id,
    input: { name: "Savings", balance: 400, type: "savings" },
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
        kind: "account",
        entity: {
          ...entity,
          id: third,
          name: "Savings",
          balance: 400,
          type: "savings",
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
          { kind: "account", entity: { ...entity, id: third, version: 2 } },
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
    f.data.listAccounts.mockResolvedValue({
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
  const uncertain = accountCommandSchema.parse({
    command: "account.create",
    requestId: third,
    budgetId: id,
    input: { name: "Unconfirmed", balance: 0 },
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
  f.data.listAccounts.mockResolvedValue({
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
  expect(f.data.mutateAccount).not.toHaveBeenCalled();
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
  await vi.waitFor(() => expect(f.data.mutateAccount).toHaveBeenCalledOnce());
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
  let reentered: Promise<AccountMutationResult> | undefined;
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
  f.data.mutateAccount.mockResolvedValue(receipt);
  await f.store.retry(other);
  expect(f.store.getSnapshot().pending).toEqual([]);
  expect(f.data.mutateAccount).toHaveBeenCalledTimes(2);
  f.store.dispose();
});

it("recovers an uncertain complete account order through the same journal and receipt", async () => {
  const storage = memoryStorage();
  const journal = createBrowserAccountJournal(
    storage,
    { instance: id, user: id },
    id,
  );
  const ordered = accountCommandSchema.parse({
    command: "account.reorder",
    requestId: third,
    budgetId: id,
    order: [
      { accountId: other, expectedVersion: 1 },
      { accountId: id, expectedVersion: 1 },
    ],
  });
  const saved: AccountMutationResult = {
    requestId: third,
    scopeRevision: 5,
    deleted: [],
    entities: [
      {
        kind: "account",
        entity: {
          ...entity,
          id: other,
          name: "Reserve",
          version: 2,
          sortOrder: "1",
        },
      },
      { kind: "account", entity: { ...entity, version: 2, sortOrder: "2" } },
    ],
  };
  const data = {
    listAccounts: vi.fn<DataAdapter["listAccounts"]>(),
    mutateAccount: vi
      .fn<DataAdapter["mutateAccount"]>()
      .mockRejectedValueOnce(platformError("transport_outcome_unknown"))
      .mockResolvedValue(saved),
  };
  const before = createAccountCollection({
    context,
    lifetime: new AbortController().signal,
    data,
    journal,
    initial: {
      ...initial,
      items: [
        entity,
        { ...entity, id: other, name: "Reserve", sortOrder: "2" },
      ],
    },
  });
  await expect(before.mutate(ordered)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(before.getSnapshot().rows.map((row) => row.id)).toEqual([other, id]);
  expect(before.getSnapshot().confirmed.map((row) => row.id)).toEqual([
    id,
    other,
  ]);
  before.dispose();
  const after = createAccountCollection({
    context,
    lifetime: new AbortController().signal,
    data,
    journal: createBrowserAccountJournal(
      storage,
      { instance: id, user: id },
      id,
    ),
    initial: {
      ...initial,
      scopeRevision: 5,
      items: saved.entities.map((value) => value.entity),
    },
  });
  try {
    expect(after.getSnapshot().pending).toHaveLength(1);
    expect(after.getSnapshot().rows.every((row) => row.pending === null)).toBe(
      true,
    );
    await after.retry(third);
    expect(after.getSnapshot().pending).toEqual([]);
    expect(
      after.getSnapshot().confirmed.map((row) => [row.id, row.version]),
    ).toEqual([
      [other, 2],
      [id, 2],
    ]);
    expect(data.mutateAccount).toHaveBeenCalledTimes(2);
    expect(data.mutateAccount.mock.calls.map((call) => call[1])).toEqual([
      ordered,
      ordered,
    ]);
    expect(journal.read()).toEqual([]);
  } finally {
    after.dispose();
  }
});

it("recovers an uncertain deletion after reload without resurrecting the removed account", async () => {
  const f = fixture();
  const deletion = accountCommandSchema.parse({
    command: "account.delete",
    requestId: other,
    budgetId: id,
    accountId: id,
    expectedVersion: 1,
    expectedScopeRevision: 4,
    replacement: null,
  });
  const committed: AccountMutationResult = {
    requestId: other,
    scopeRevision: 5,
    entities: [],
    deleted: [
      { kind: "account", id, budgetId: id, version: 2, bankAccountId: null },
    ],
  };
  const saving = f.store.mutate(deletion);
  expect(f.store.getSnapshot().rows).toEqual([]);
  expect(f.store.getSnapshot().confirmed).toEqual([entity]);
  const unknown = expect(saving).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await Promise.resolve();
  f.write.reject(platformError("transport_outcome_unknown"));
  await unknown;
  expect(f.journal.read()).toEqual([deletion]);
  f.lifetime.abort();
  const lifetime = new AbortController();
  const mutateAccount = vi.fn<DataAdapter["mutateAccount"]>(
    async () => committed,
  );
  const restored = createAccountCollection({
    context,
    lifetime: lifetime.signal,
    initial: { ...initial, scopeRevision: 5, items: [] },
    journal: f.journal,
    data: {
      listAccounts: async () => ({ ...initial, scopeRevision: 5, items: [] }),
      mutateAccount,
    },
  });
  expect(restored.getSnapshot().rows).toEqual([]);
  expect(restored.getSnapshot().pending).toMatchObject([
    { operation: "account.delete", status: "uncertain" },
  ]);
  await expect(restored.retry(other)).resolves.toEqual(committed);
  expect(mutateAccount.mock.calls[0]?.[1]).toEqual(deletion);
  expect(f.data.mutateAccount).toHaveBeenCalledTimes(1);
  expect(mutateAccount).toHaveBeenCalledTimes(1);
  expect(restored.getSnapshot().confirmed).toEqual([]);
  expect(restored.getSnapshot().pending).toEqual([]);
  expect(f.journal.read()).toEqual([]);
  lifetime.abort();
});
