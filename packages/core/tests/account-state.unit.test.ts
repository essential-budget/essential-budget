import { expect, it } from "vitest";
import { accountCommandSchema, type AccountEntity } from "../src/accounts.js";
import { matchesAccountReceipt } from "../src/account-receipt.js";
import {
  initialAccountRecords,
  applyAccountRead,
  applyAccountReceipt,
  revokeAccountRecords,
  optimisticAccountRows,
  accountMutationResource,
  accountMutationsOverlap,
} from "../src/account-state.js";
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
const create = accountCommandSchema.parse({
  command: "account.create",
  requestId: id,
  budgetId: id,
  input: { name: " Cash ", balance: 250 },
});
const update = accountCommandSchema.parse({
  command: "account.update",
  requestId: id,
  budgetId: id,
  accountId: id,
  expectedVersion: 1,
  patch: { name: "Updated" },
});
const adjust = accountCommandSchema.parse({
  command: "account.adjustBalance",
  requestId: id,
  budgetId: id,
  accountId: id,
  expectedVersion: 1,
  input: { balance: -50 },
});
const receipt = (account = entity, scopeRevision = 1) => ({
  requestId: id,
  entities: [{ kind: "account", entity: account }],
  deleted: [],
  scopeRevision,
});
const read = (items = [entity], scopeRevision = 0) => ({
  budgetId: id,
  permission: "owner",
  scopeRevision,
  items,
});

it("correlates every account action with scope, identity, version and normalized fields", () => {
  expect(accountMutationsOverlap(create, create)).toBe(true);
  expect(accountMutationsOverlap(create, update)).toBe(false);
  expect(
    accountMutationsOverlap(
      update,
      accountCommandSchema.parse({ ...update, requestId: other }),
    ),
  ).toBe(true);

  expect(matchesAccountReceipt(create, receipt())).toBe(true);
  for (const [command, result] of [
    [{}, receipt()],
    [create, {}],
    [create, { ...receipt(), requestId: other }],
    [create, receipt({ ...entity, budgetId: other })],
    [create, receipt({ ...entity, version: 2 })],
    [create, receipt({ ...entity, bankAccountId: other })],
    [create, receipt({ ...entity, name: "Other" })],
    [create, receipt({ ...entity, type: "savings" })],
  ])
    expect(matchesAccountReceipt(command, result)).toBe(false);
  const precise = {
    command: "account.create",
    requestId: id,
    budgetId: id,
    input: { name: "Cash", balance: 250, sortOrder: undefined },
  };
  expect(matchesAccountReceipt(precise, receipt())).toBe(true);
  expect(
    matchesAccountReceipt(
      { ...precise, input: { ...precise.input, sortOrder: "2" } },
      receipt(),
    ),
  ).toBe(false);
  const saved = { ...entity, name: "Updated", version: 2 };
  expect(matchesAccountReceipt(update, receipt(saved))).toBe(true);
  for (const patch of [
    { id: other },
    { version: 1 },
    { name: "Cash" },
    { budgetId: other },
  ])
    expect(matchesAccountReceipt(update, receipt({ ...saved, ...patch }))).toBe(
      false,
    );
  expect(
    matchesAccountReceipt(
      { ...update, expectedVersion: Number.MAX_SAFE_INTEGER },
      receipt(saved),
    ),
  ).toBe(false);
  expect(
    matchesAccountReceipt(
      { ...update, patch: { name: "Updated", description: undefined } },
      receipt(saved),
    ),
  ).toBe(true);
  expect(
    matchesAccountReceipt(
      { ...update, patch: { description: "" } },
      receipt(saved),
    ),
  ).toBe(false);
  expect(
    matchesAccountReceipt(
      adjust,
      receipt({ ...entity, balance: -50, version: 2 }),
    ),
  ).toBe(true);
  expect(
    matchesAccountReceipt(adjust, receipt({ ...entity, version: 2 })),
  ).toBe(false);
});
it("orders detached immutable records with exact ranks and refuses foreign collections", () => {
  const input = read([
    { ...entity, id: other },
    {
      ...entity,
      sortOrder:
        "1.000000000000000000000000000000000000000000000000000000000001",
      id: third,
    },
    entity,
  ]);
  const state = initialAccountRecords(input);
  expect(state.rows.map((row) => row.id)).toEqual([id, other, third]);
  input.items[0]!.name = "Changed input";
  expect(state.rows[1]?.name).toBe("Cash");
  expect(Object.isFrozen(state)).toBe(true);
  expect(Object.isFrozen(state.rows)).toBe(true);
  expect(Object.isFrozen(state.rows[0])).toBe(true);
  expect(() => initialAccountRecords(read([entity, entity]))).toThrow();
  expect(() =>
    applyAccountRead(state, { ...read([]), budgetId: other }),
  ).toThrow("invalid_input");
  expect(() =>
    applyAccountReceipt(state, receipt({ ...entity, budgetId: other })),
  ).toThrow("invalid_input");
});
it("accepts out-of-order receipts per entity while fencing stale full reads and deleted-row replay", () => {
  const original = initialAccountRecords(read());
  const second = applyAccountReceipt(
    original,
    receipt({ ...entity, id: other }, 7),
  );
  expect(second).toMatchObject({ scopeRevision: 7, readRevision: 0 });
  const first = applyAccountReceipt(
    second,
    receipt({ ...entity, version: 2, balance: 400 }, 6),
  );
  expect(first.rows.map((row) => [row.id, row.balance])).toEqual([
    [id, 400],
    [other, 250],
  ]);
  expect(
    applyAccountReceipt(first, receipt({ ...entity, balance: 900 }, 8)),
  ).toBe(first);
  expect(applyAccountRead(first, read([], 6))).toBe(first);
  const current = applyAccountRead(first, read([], 7));
  expect(current).toMatchObject({
    rows: [],
    scopeRevision: 7,
    readRevision: 7,
  });
  expect(
    applyAccountReceipt(current, receipt({ ...entity, version: 2 }, 6)),
  ).toBe(current);
  expect(
    applyAccountReceipt(current, receipt({ ...entity, id: other }, 7)),
  ).toBe(current);
  const revoked = revokeAccountRecords(first);
  expect(revoked).toMatchObject({ rows: [], permission: null });
  expect(
    applyAccountReceipt(revoked, receipt({ ...entity, version: 3 }, 9)),
  ).toBe(revoked);
  expect(
    applyAccountRead(revoked, { ...read([entity], 9), permission: "view" }),
  ).toMatchObject({ permission: "view", rows: [entity] });
  expect(original.rows[0]?.balance).toBe(250);
});
it("keeps draft optimism separate from versions, metadata, authority and exact display order", () => {
  const state = initialAccountRecords(
    read([
      { ...entity, sortOrder: "2" },
      { ...entity, id: third, sortOrder: "1" },
    ]),
  );
  const pending = [
    { command: create, status: "saving" as const },
    { command: { ...create, requestId: other }, status: "uncertain" as const },
    { command: update, status: "saving" as const },
    { command: adjust, status: "uncertain" as const },
    {
      command: accountCommandSchema.parse({
        ...update,
        patch: { description: undefined, iconName: "pig" },
      }),
      status: "saving" as const,
    },
    { command: { ...update, accountId: other }, status: "saving" as const },
    { command: { ...create, budgetId: other }, status: "saving" as const },
  ];
  const rows = optimisticAccountRows(state, pending);
  expect(rows.map((row) => row.id)).toEqual([
    third,
    id,
    `pending:${id}`,
    `pending:${other}`,
  ]);
  expect(rows[1]).toMatchObject({
    name: "Updated",
    balance: -50,
    version: 1,
    description: null,
    iconName: "pig",
    pending: "saving",
  });
  expect(rows[2]).toMatchObject({
    name: "Cash",
    version: null,
    sortOrder: null,
    pending: "saving",
  });
  expect(Object.isFrozen(rows[1])).toBe(true);
  expect(Object.isFrozen(rows)).toBe(true);
  expect(state.rows.find((row) => row.id === id)?.name).toBe("Cash");
  const ranked = accountCommandSchema.parse({
    ...create,
    input: { name: "Cash", balance: 0, sortOrder: "1" },
  });
  expect(
    optimisticAccountRows(state, [
      { command: ranked, status: "saving" },
      ...pending.slice(0, 2),
    ]).map((row) => row.id),
  ).toEqual([third, id, `pending:${id}`, `pending:${other}`]);
  expect(
    optimisticAccountRows(state, [{ command: ranked, status: "saving" }]).map(
      (row) => row.id,
    ),
  ).toEqual([third, `pending:${id}`, id]);
  expect(
    optimisticAccountRows({ ...state, permission: "edit" }, pending)[1]?.name,
  ).toBe("Updated");
  expect(
    optimisticAccountRows({ ...state, permission: "view" }, pending),
  ).toHaveLength(2);
  expect(optimisticAccountRows(revokeAccountRecords(state), pending)).toEqual(
    [],
  );
  expect(
    optimisticAccountRows(state, [
      { command: create, status: "saving" },
      { command: { ...ranked, requestId: other }, status: "saving" },
    ]).map((row) => row.id),
  ).toEqual([third, `pending:${other}`, id, `pending:${id}`]);
  expect(accountMutationResource(create)).toBe(`create:${id}`);
  expect(accountMutationResource(update)).toBe(id);
});

it("correlates and presents all editor fields together without changing committed state or rank", () => {
  const edit = accountCommandSchema.parse({
    command: "account.edit",
    requestId: other,
    budgetId: id,
    accountId: id,
    expectedVersion: 1,
    input: {
      name: "Edited savings",
      description: "Synthetic detail",
      iconName: "custom:synthetic",
      type: "savings",
      balance: -50,
    },
  });
  if (edit.command !== "account.edit")
    throw new Error("Invalid editor fixture");
  const saved = { ...entity, ...edit.input, version: 2 };
  const committed = { ...receipt(saved), requestId: other };
  expect(matchesAccountReceipt(edit, committed)).toBe(true);
  for (const field of Object.keys(edit.input)) {
    expect(
      matchesAccountReceipt(edit, {
        ...committed,
        entities: [
          {
            kind: "account",
            entity: {
              ...saved,
              [field]: entity[field as keyof typeof edit.input],
            },
          },
        ],
      }),
    ).toBe(false);
  }
  const state = initialAccountRecords(read());
  const rows = optimisticAccountRows(state, [
    { command: edit, status: "saving" },
  ]);
  expect(rows).toEqual([{ ...entity, ...edit.input, pending: "saving" }]);
  expect(state.rows).toEqual([entity]);
  expect(accountMutationResource(edit)).toBe(id);
});
