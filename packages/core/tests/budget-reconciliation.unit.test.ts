import { describe, expect, it } from "vitest";
import {
  initialBudgetRecords,
  applyBudgetReceipt,
  applyBudgetRead,
} from "../src/budget-reconciliation.js";
import { budgetEntitySchema, matchesBudgetReceipt } from "../src/budgets.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const entity = budgetEntitySchema.parse({
  id,
  name: "Original",
  currency: "USD",
  permission: "owner",
  receiptsFirst: false,
  shareDetailsVisibleToAll: false,
  sharingMode: "personal",
  isAiGenerated: false,
  themeId: null,
  iconSetId: null,
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
  version: 1,
});
const row = {
  id,
  name: "Original",
  currency: "USD",
  permission: "owner",
  version: 1,
};
const upsert = (version: number, name = "Changed", target = id) => ({
  requestId,
  scopeRevision: 1,
  entities: [
    { kind: "budget", entity: { ...entity, id: target, version, name } },
  ],
  deleted: [],
});
const deletion = (version: number, target = id) => ({
  requestId,
  scopeRevision: 1,
  entities: [],
  deleted: [{ kind: "budget", id: target, version }],
});
const read = (budgets: unknown[]) => ({ scopeRevision: 1, budgets });

describe("confirmed budget collection reconciliation", () => {
  it("copies and freezes initial state without retaining caller-owned objects", () => {
    const input = [{ ...row }];
    const state = initialBudgetRecords(input);
    input[0]!.name = "Caller changed";
    expect(state.rows[0]?.name).toBe("Original");
    for (const value of [state, state.rows, state.rows[0], state.tombstones])
      expect(Object.isFrozen(value)).toBe(true);
    expect(initialBudgetRecords([]).rows).toEqual([]);
    expect(() => initialBudgetRecords([row, row])).toThrow("invalid_input");
    expect(() =>
      initialBudgetRecords([{ ...row, permission: "administrator" }]),
    ).toThrow();
  });
  it("applies new and higher committed versions while ignoring duplicate and stale upserts", () => {
    const empty = initialBudgetRecords([]);
    const first = applyBudgetReceipt(empty, upsert(1));
    const latest = applyBudgetReceipt(first, upsert(3, "Latest"));
    expect(applyBudgetReceipt(latest, upsert(2)).rows[0]?.name).toBe("Latest");
    expect(
      applyBudgetReceipt(latest, upsert(3, "Duplicate")).rows[0]?.name,
    ).toBe("Latest");
    expect(empty.rows).toEqual([]);
    expect(first.rows[0]?.version).toBe(1);
  });
  it("keeps delete versions so reordered receipts cannot resurrect deleted rows", () => {
    const state = initialBudgetRecords([row]);
    expect(
      applyBudgetReceipt(applyBudgetReceipt(state, upsert(3)), deletion(2))
        .rows,
    ).toHaveLength(1);
    const deleted = applyBudgetReceipt(state, deletion(2));
    expect(deleted.rows).toEqual([]);
    expect(deleted.tombstones).toEqual({ [id]: 2 });
    expect(applyBudgetReceipt(deleted, deletion(2))).toEqual(deleted);
    expect(applyBudgetReceipt(deleted, upsert(1)).rows).toEqual([]);
    expect(applyBudgetReceipt(deleted, upsert(2)).rows).toEqual([]);
    expect(applyBudgetReceipt(deleted, upsert(3)).tombstones).toEqual({});
    expect(
      applyBudgetReceipt(initialBudgetRecords([]), deletion(1, other))
        .tombstones,
    ).toEqual({ [other]: 1 });
    expect(applyBudgetReceipt(state, deletion(1)).rows).toEqual([]);
  });
  it("accepts current authorized reads while preserving newer confirmed versions and deletions", () => {
    const updated = applyBudgetReceipt(
      initialBudgetRecords([row]),
      upsert(3, "Latest"),
    );
    expect(applyBudgetRead(updated, read([entity])).rows[0]?.name).toBe(
      "Latest",
    );
    expect(
      applyBudgetRead(
        updated,
        read([{ ...entity, version: 3, permission: "view" }]),
      ).rows[0]?.permission,
    ).toBe("view");
    const deleted = applyBudgetReceipt(updated, deletion(4));
    expect(
      applyBudgetRead(deleted, read([{ ...entity, version: 4 }])).rows,
    ).toEqual([]);
    const restored = applyBudgetRead(
      deleted,
      read([{ ...entity, version: 5 }]),
    );
    expect(restored.rows[0]?.version).toBe(5);
    expect(restored.tombstones).toEqual({});
    expect(
      applyBudgetRead(initialBudgetRecords([]), read([entity])).rows,
    ).toEqual([row]);
  });
  it("removes inaccessible rows without permanently hiding a later grant at the same version", () => {
    const removed = applyBudgetRead(initialBudgetRecords([row]), read([]));
    expect(removed.rows).toEqual([]);
    expect(removed.tombstones).toEqual({});
    expect(applyBudgetRead(removed, read([entity])).rows).toEqual([row]);
    expect(() =>
      applyBudgetRead(removed, { scopeRevision: -1, budgets: [] }),
    ).toThrow();
    expect(() => applyBudgetReceipt(removed, {})).toThrow();
  });
});

it("retains full confirmed settings without inventing details from bootstrap summaries", () => {
  const initial = initialBudgetRecords([row]);
  expect(initial.details).toEqual({});
  const input = {
    ...entity,
    receiptsFirst: true,
    themeId: other,
    iconSetId: requestId,
  };
  const loaded = applyBudgetRead(initial, read([input]));
  input.receiptsFirst = false;
  expect(loaded.details[id]).toMatchObject({
    receiptsFirst: true,
    themeId: other,
    iconSetId: requestId,
  });
  expect(Object.isFrozen(loaded.details)).toBe(true);
  expect(Object.isFrozen(loaded.details[id])).toBe(true);
  const changed = applyBudgetReceipt(loaded, upsert(3));
  const stale = applyBudgetRead(changed, read([entity]));
  expect(stale.details[id]?.version).toBe(3);
  expect(applyBudgetReceipt(changed, upsert(2)).details[id]?.version).toBe(3);
  const summaryOnly = initialBudgetRecords([{ ...row, version: 4 }]);
  expect(applyBudgetRead(summaryOnly, read([entity])).details).toEqual({});
});

it("removes full details after deletion or revoked access and accepts current permissions", () => {
  const loaded = applyBudgetRead(initialBudgetRecords([row]), read([entity]));
  const denied = applyBudgetRead(loaded, read([]));
  expect(denied.details).toEqual({});
  const returned = applyBudgetRead(
    denied,
    read([{ ...entity, permission: "view" }]),
  );
  expect(returned.details[id]?.permission).toBe("view");
  const deleted = applyBudgetReceipt(loaded, deletion(2));
  expect(deleted.details).toEqual({});
  expect(applyBudgetRead(deleted, read([entity])).details).toEqual({});
  expect(loaded.details[id]?.permission).toBe("owner");
});

describe("request-bound budget receipt confirmation", () => {
  const create = {
    command: "budget.create",
    requestId,
    input: { name: "Created", currency: "USD" },
  };
  const update = {
    command: "budget.update",
    requestId,
    budgetId: id,
    expectedVersion: 1,
    patch: { name: "Changed" },
  };
  const remove = {
    command: "budget.delete",
    requestId,
    budgetId: id,
    expectedVersion: 1,
  };
  it("accepts only the matching action, target, request and committed next version", () => {
    expect(matchesBudgetReceipt(create, upsert(1))).toBe(true);
    expect(matchesBudgetReceipt(update, upsert(2))).toBe(true);
    expect(matchesBudgetReceipt(remove, deletion(2))).toBe(true);
    for (const [command, result] of [
      [null, upsert(1)],
      [create, null],
      [create, { ...upsert(1), requestId: other }],
      [create, deletion(1)],
      [create, upsert(2)],
      [
        create,
        {
          ...upsert(1),
          entities: [
            { kind: "budget", entity: { ...entity, permission: "view" } },
          ],
        },
      ],
      [{ ...update, expectedVersion: Number.MAX_SAFE_INTEGER }, upsert(2)],
      [update, deletion(2)],
      [update, upsert(2, "Other", other)],
      [update, upsert(3)],
      [remove, upsert(2)],
      [remove, deletion(2, other)],
      [remove, deletion(3)],
    ])
      expect(matchesBudgetReceipt(command, result)).toBe(false);
  });
});

it("never invents grouping from historical receipts and lets a fresh read fill missing details", () => {
  const { sharingMode, ...legacy } = entity;
  expect(sharingMode).toBe("personal");
  const original = applyBudgetRead(
    initialBudgetRecords([]),
    read([{ ...entity, sharingMode: "shared" }]),
  );
  const receipt = {
    ...upsert(2),
    entities: [
      {
        kind: "budget",
        entity: { ...legacy, version: 2, name: "Legacy rename" },
      },
    ],
  };
  const changed = applyBudgetReceipt(original, receipt);
  expect(changed.rows[0]?.name).toBe("Legacy rename");
  expect(changed.details).toEqual({});
  const refreshed = applyBudgetRead(
    changed,
    read([
      { ...entity, version: 2, sharingMode: "shared", name: "Legacy rename" },
    ]),
  );
  expect(refreshed.details[id]?.sharingMode).toBe("shared");
  expect(applyBudgetReceipt(refreshed, receipt)).toEqual(refreshed);
  expect(original.details[id]?.sharingMode).toBe("shared");
});
