import { expect, it } from "vitest";
import {
  accountCommandSchema,
  accountMutationResultSchema,
  type AccountEntity,
} from "../src/accounts.js";
import { matchesAccountReceipt } from "../src/account-receipt.js";
import {
  initialAccountRecords,
  applyAccountRead,
  applyAccountReceipt,
  revokeAccountRecords,
  optimisticAccountRows,
  accountMutationResource,
} from "../src/account-state.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const account: AccountEntity = {
  id: id(2),
  budgetId: id(1),
  version: 3,
  name: "Synthetic checking",
  type: "checking",
  balance: 100,
  description: null,
  iconName: null,
  bankAccountId: null,
  lastModifiedBy: null,
  sortOrder: "1",
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
};
const replacement = {
  ...account,
  id: id(3),
  version: 7,
  name: "Synthetic replacement",
  balance: 500,
  sortOrder: "2",
};
const request = {
  command: "account.delete",
  requestId: id(4),
  budgetId: id(1),
  accountId: account.id,
  expectedVersion: 3,
  expectedScopeRevision: 9,
  replacement: { accountId: replacement.id, expectedVersion: 7 },
};
const tombstone = {
  kind: "account",
  id: account.id,
  budgetId: id(1),
  version: 4,
  bankAccountId: null,
};
const deleted = {
  requestId: id(4),
  entities: [],
  deleted: [tombstone],
  scopeRevision: 10,
};
const moved = {
  ...deleted,
  entities: [
    { kind: "account", entity: { ...replacement, balance: 600, version: 8 } },
  ],
};
const upsert = (entity: AccountEntity, revision = 9) => ({
  requestId: id(5),
  scopeRevision: revision,
  entities: [{ kind: "account", entity }],
  deleted: [],
});
const read = (items = [account, replacement], scopeRevision = 8) => ({
  budgetId: id(1),
  permission: "owner",
  scopeRevision,
  items,
});

it("requires explicit deletion choices and the reviewed account, replacement and impact versions", () => {
  expect(accountCommandSchema.parse(request)).toEqual(request);
  expect(
    accountCommandSchema.parse({
      ...request,
      replacement: null,
      expectedScopeRevision: 0,
    }),
  ).toMatchObject({ replacement: null });
  for (const patch of [
    { replacement: undefined },
    { replacement: { accountId: account.id, expectedVersion: 3 } },
    { replacement: { accountId: id(3), expectedVersion: 0 } },
    {
      replacement: {
        accountId: id(3),
        expectedVersion: 7,
        transferBalance: true,
      },
    },
    { expectedScopeRevision: -1 },
    { expectedScopeRevision: 0.5 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { expectedVersion: 0 },
    { affectedFlows: 0 },
  ])
    expect(
      accountCommandSchema.safeParse({ ...request, ...patch }).success,
    ).toBe(false);
});

it("accepts only one complete scoped tombstone and at most one distinct surviving account", () => {
  expect(accountMutationResultSchema.parse(deleted)).toEqual(deleted);
  expect(accountMutationResultSchema.parse(moved)).toEqual(moved);
  expect(
    accountMutationResultSchema.parse({
      ...deleted,
      deleted: [{ ...tombstone, bankAccountId: id(6) }],
    }),
  ).toMatchObject({ deleted: [{ bankAccountId: id(6) }] });
  for (const result of [
    { ...deleted, deleted: [] },
    { ...deleted, deleted: [tombstone, tombstone] },
    { ...deleted, deleted: [{ ...tombstone, bankAccountId: undefined }] },
    { ...deleted, deleted: [{ ...tombstone, version: 0 }] },
    { ...deleted, entities: [{ kind: "account", entity: account }] },
    {
      ...deleted,
      entities: [
        { kind: "account", entity: { ...replacement, budgetId: id(8) } },
      ],
    },
    {
      ...moved,
      entities: [
        ...moved.entities,
        { kind: "account", entity: { ...replacement, id: id(8) } },
      ],
    },
  ])
    expect(accountMutationResultSchema.safeParse(result).success).toBe(false);
});

it("binds deletion to the exact target/version/revision and optional changed replacement", () => {
  expect(matchesAccountReceipt(request, deleted)).toBe(true);
  expect(matchesAccountReceipt(request, moved)).toBe(true);
  expect(
    matchesAccountReceipt({ ...request, replacement: null }, deleted),
  ).toBe(true);
  for (const command of [
    { ...request, expectedVersion: Number.MAX_SAFE_INTEGER },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
    { ...request, budgetId: id(8) },
    { ...request, accountId: id(7) },
    { ...request, expectedVersion: 2 },
    { ...request, expectedScopeRevision: 8 },
    { ...request, replacement: null },
    {
      ...request,
      replacement: {
        accountId: replacement.id,
        expectedVersion: Number.MAX_SAFE_INTEGER,
      },
    },
    { ...request, replacement: { accountId: id(8), expectedVersion: 7 } },
    {
      ...request,
      replacement: { accountId: replacement.id, expectedVersion: 6 },
    },
  ])
    expect(matchesAccountReceipt(command, moved)).toBe(false);
  expect(matchesAccountReceipt(request, upsert(replacement))).toBe(false);
  expect(
    matchesAccountReceipt(
      {
        command: "account.update",
        requestId: id(4),
        budgetId: id(1),
        accountId: replacement.id,
        expectedVersion: 7,
        patch: { name: replacement.name },
      },
      moved,
    ),
  ).toBe(false);
  expect(
    matchesAccountReceipt(
      {
        command: "account.reorder",
        requestId: id(4),
        budgetId: id(1),
        order: [{ accountId: replacement.id, expectedVersion: 7 }],
      },
      moved,
    ),
  ).toBe(false);
});

it("retains immutable per-ID tombstones so delayed receipts cannot resurrect a deleted account", () => {
  const initial = initialAccountRecords(read());
  const removed = applyAccountReceipt(initial, moved);
  expect(removed.rows).toEqual([{ ...replacement, balance: 600, version: 8 }]);
  expect(removed.tombstones).toEqual({ [account.id]: 4 });
  expect(removed).toMatchObject({ scopeRevision: 10, readRevision: 8 });
  expect(Object.isFrozen(removed.tombstones)).toBe(true);
  expect(initial.rows).toHaveLength(2);
  expect(initial.tombstones).toEqual({});
  expect(applyAccountReceipt(removed, upsert(account))).toBe(removed);
  expect(
    applyAccountReceipt(removed, upsert({ ...account, version: 4 }, 10)),
  ).toBe(removed);
  expect(applyAccountReceipt(removed, deleted)).toBe(removed);
  expect(applyAccountRead(removed, read())).toBe(removed);
  const absent = applyAccountReceipt(
    initialAccountRecords(read([replacement])),
    deleted,
  );
  expect(absent.tombstones).toEqual({ [account.id]: 4 });
  expect(applyAccountReceipt(absent, upsert(account))).toBe(absent);
  const newer = initialAccountRecords(
    read([{ ...account, version: 5 }, replacement]),
  );
  expect(applyAccountReceipt(newer, deleted)).toBe(newer);
  const current = applyAccountRead(
    removed,
    read([{ ...replacement, version: 8, balance: 600 }], 10),
  );
  expect(current.tombstones).toEqual({});
  expect(applyAccountReceipt(current, upsert(account, 9))).toBe(current);
  expect(applyAccountReceipt(current, deleted)).toBe(current);
  expect(revokeAccountRecords(removed)).toMatchObject({
    rows: [],
    tombstones: {},
    permission: null,
  });
  expect(() =>
    applyAccountReceipt(initial, {
      ...deleted,
      deleted: [{ ...tombstone, budgetId: id(7) }],
    }),
  ).toThrow("invalid_input");
});

it("hides only the pending target without altering confirmed money, versions or recovered rows", () => {
  const initial = initialAccountRecords(read());
  const command = accountCommandSchema.parse(request);
  expect(accountMutationResource(command)).toBe(account.id);
  expect(
    optimisticAccountRows(initial, [{ command, status: "saving" }]).map(
      (row) => [row.id, row.balance, row.version],
    ),
  ).toEqual([[replacement.id, 500, 7]]);
  expect(initial.rows).toEqual([account, replacement]);
  expect(
    optimisticAccountRows(initial, [
      { command: { ...command, budgetId: id(8) }, status: "uncertain" },
    ]),
  ).toHaveLength(2);
  expect(optimisticAccountRows(initial, [])).toHaveLength(2);
  expect(
    optimisticAccountRows(
      initialAccountRecords({ ...read(), permission: "view" }),
      [{ command, status: "saving" }],
    ),
  ).toHaveLength(2);
});
