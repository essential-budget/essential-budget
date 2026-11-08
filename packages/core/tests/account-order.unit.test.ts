import { expect, it } from "vitest";
import {
  accountCommandSchema,
  accountOrderSchema,
  accountMutationResultSchema,
  type AccountEntity,
} from "../src/accounts.js";
import { moveAccountOrder } from "../src/account-order.js";
import { matchesAccountReceipt } from "../src/account-receipt.js";
import {
  initialAccountRecords,
  applyAccountReceipt,
  optimisticAccountRows,
  accountMutationResource,
} from "../src/account-state.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const row = (value: number): AccountEntity => ({
  id: id(value),
  budgetId: id(10),
  name: `Account ${value}`,
  description: null,
  iconName: null,
  type: "checking",
  balance: value * 100,
  bankAccountId: null,
  sortOrder: String(value),
  version: value,
  lastModifiedBy: id(11),
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
});
const rows = [row(1), row(2), row(3), row(4)];
const command = accountCommandSchema.parse({
  command: "account.reorder",
  requestId: id(20),
  budgetId: id(10),
  order: [
    { accountId: id(2), expectedVersion: 2 },
    { accountId: id(1), expectedVersion: 1 },
  ],
});
const result = {
  requestId: id(20),
  scopeRevision: 5,
  deleted: [],
  entities: [
    { kind: "account", entity: { ...row(2), version: 3, sortOrder: "1" } },
    { kind: "account", entity: { ...row(1), version: 2, sortOrder: "2" } },
  ],
};
const initial = () =>
  initialAccountRecords({
    budgetId: id(10),
    permission: "edit",
    scopeRevision: 4,
    items: rows.slice(0, 2),
  });

it("moves the visible target in the complete order without displacing hidden neighbors", () => {
  const down = moveAccountOrder(rows, [id(1), id(3)], id(1), 1)!;
  expect(down).toEqual([
    { accountId: id(2), expectedVersion: 2 },
    { accountId: id(3), expectedVersion: 3 },
    { accountId: id(1), expectedVersion: 1 },
    { accountId: id(4), expectedVersion: 4 },
  ]);
  expect(
    moveAccountOrder(rows, [id(1), id(3)], id(3), 0)?.map(
      (entry) => entry.accountId,
    ),
  ).toEqual([id(3), id(1), id(2), id(4)]);
  expect(
    moveAccountOrder(
      rows,
      rows.map((entry) => entry.id),
      id(4),
      1,
    )?.map((entry) => entry.accountId),
  ).toEqual([id(1), id(4), id(2), id(3)]);
  expect(rows.map((entry) => entry.id)).toEqual([id(1), id(2), id(3), id(4)]);
  for (const index of [-1, 4, 0.5, Number.NaN, Infinity, 0])
    expect(moveAccountOrder(rows, [id(1), id(3)], id(1), index)).toBeNull();
  expect(moveAccountOrder(rows, [id(1), id(3)], id(2), 1)).toBeNull();
  expect(moveAccountOrder(rows, [id(1), id(1)], id(1), 1)).toBeNull();
  expect(moveAccountOrder(rows, [id(1), id(5)], id(1), 1)).toBeNull();
  expect(moveAccountOrder([], [], id(1), 0)).toBeNull();
});

it("requires complete strict versioned identities without accepting client ranks or duplicate IDs", () => {
  expect(command.command).toBe("account.reorder");
  for (const order of [
    [],
    [{ accountId: id(1), expectedVersion: 0 }],
    [{ accountId: id(1), expectedVersion: 1, sortOrder: "1" }],
    [
      { accountId: id(1), expectedVersion: 1 },
      { accountId: id(1), expectedVersion: 2 },
    ],
  ])
    expect(accountOrderSchema.safeParse(order).success).toBe(false);
  expect(
    accountCommandSchema.safeParse({ ...command, actor: id(11) }).success,
  ).toBe(false);
  expect(
    accountMutationResultSchema.safeParse({
      ...result,
      entities: [result.entities[0], result.entities[0]],
    }).success,
  ).toBe(false);
  expect(
    accountMutationResultSchema.safeParse({ ...result, entities: [] }).success,
  ).toBe(false);
});

it("correlates every reordered identity, next version and server-derived rank while single-row commands stay strict", () => {
  expect(matchesAccountReceipt(command, result)).toBe(true);
  expect(
    matchesAccountReceipt(command, {
      ...result,
      entities: result.entities.slice(0, 1),
    }),
  ).toBe(false);
  expect(
    matchesAccountReceipt(command, {
      ...result,
      entities: [...result.entities].reverse(),
    }),
  ).toBe(false);
  for (const patch of [
    { budgetId: id(9) },
    { id: id(9) },
    { version: 4 },
    { sortOrder: "1.5" },
  ]) {
    expect(
      matchesAccountReceipt(command, {
        ...result,
        entities: [
          result.entities[0],
          {
            kind: "account",
            entity: { ...result.entities[1]!.entity, ...patch },
          },
        ],
      }),
    ).toBe(false);
  }
  expect(
    matchesAccountReceipt(
      {
        ...command,
        order: [
          { accountId: id(2), expectedVersion: Number.MAX_SAFE_INTEGER },
          { accountId: id(1), expectedVersion: 1 },
        ],
      },
      result,
    ),
  ).toBe(false);
  expect(
    matchesAccountReceipt(
      {
        command: "account.update",
        requestId: id(20),
        budgetId: id(10),
        accountId: id(2),
        expectedVersion: 2,
        patch: { name: "Account 2" },
      },
      result,
    ),
  ).toBe(false);
});

it("merges batch receipts by individual version and never resurrects rows from a later complete read", () => {
  const before = initial();
  const saved = applyAccountReceipt(before, result);
  expect(
    saved.rows.map((entry) => [
      entry.id,
      entry.sortOrder,
      entry.version,
      entry.balance,
    ]),
  ).toEqual([
    [id(2), "1", 3, 200],
    [id(1), "2", 2, 100],
  ]);
  expect(saved.scopeRevision).toBe(5);
  expect(saved.readRevision).toBe(4);
  expect(before.rows.map((entry) => entry.version)).toEqual([1, 2]);
  expect(Object.isFrozen(saved.rows[0])).toBe(true);
  expect(applyAccountReceipt(saved, result)).toBe(saved);
  const newerFirst = applyAccountReceipt(before, {
    ...result,
    scopeRevision: 6,
    entities: [
      {
        kind: "account",
        entity: { ...row(1), name: "Newer edit", version: 4 },
      },
    ],
  });
  const mixed = applyAccountReceipt(newerFirst, result);
  expect(mixed.rows.find((entry) => entry.id === id(1))?.name).toBe(
    "Newer edit",
  );
  expect(mixed.rows.find((entry) => entry.id === id(2))?.version).toBe(3);
  expect(mixed.scopeRevision).toBe(6);
  const later = initialAccountRecords({
    budgetId: id(10),
    permission: "owner",
    scopeRevision: 7,
    items: [],
  });
  expect(applyAccountReceipt(later, result)).toBe(later);
  expect(() =>
    applyAccountReceipt(before, {
      ...result,
      entities: [
        result.entities[0],
        { kind: "account", entity: { ...row(1), budgetId: id(9) } },
      ],
    }),
  ).toThrow();
});

it("keeps order optimism separate from balances and confirmed versions", () => {
  const before = initial();
  const optimistic = optimisticAccountRows(before, [
    { command, status: "uncertain" },
  ]);
  expect(
    optimistic.map((entry) => [
      entry.id,
      entry.balance,
      entry.version,
      entry.pending,
    ]),
  ).toEqual([
    [id(2), 200, 2, "uncertain"],
    [id(1), 100, 1, "uncertain"],
  ]);
  expect(before.rows.map((entry) => entry.sortOrder)).toEqual(["1", "2"]);
  expect(accountMutationResource(command)).toBe(`order:${id(10)}`);
  const missing = accountCommandSchema.parse({
    ...command,
    order: [{ accountId: id(9), expectedVersion: 1 }],
  });
  expect(
    optimisticAccountRows(before, [
      { command: missing, status: "saving" },
    ]).every((entry) => entry.pending === null),
  ).toBe(true);
});
