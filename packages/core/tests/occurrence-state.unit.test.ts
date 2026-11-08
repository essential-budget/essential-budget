import { describe, expect, it } from "vitest";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  revokeOccurrenceRecords,
  optimisticOccurrenceRows,
  occurrenceCollectionStatus,
  retainOccurrenceView,
} from "../src/occurrence-state.js";
import { platformError } from "../src/errors.js";
import {
  occurrenceMutationIntent,
  occurrenceIntentCommand,
} from "../src/occurrence-intent.js";
import {
  metadata,
  snapshot,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const seed = { budgetId: id(20), permission: "owner", scopeRevision: 7 };
const change = {
  ...metadata,
  id: id(70),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  amount: 0,
  description: null,
};
function read() {
  return {
    ...snapshot(),
    permission: "owner",
    changes: [change],
    openTransactions: [payment()],
  };
}
function records() {
  return applyOccurrenceRead(initialOccurrenceRecords(seed), read());
}
function intent(reset = false) {
  const target = {
    requestId: id(90),
    budgetId: id(20),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    expectedFlowVersion: 1,
    expectedVersion: 1,
  };
  return occurrenceMutationIntent(
    reset
      ? { ...target, command: "occurrence.reset" }
      : {
          ...target,
          command: "occurrence.update",
          patch: {
            name: { operation: "set", value: "Changed" },
            amount: { operation: "inherit" },
          },
        },
    change,
  );
}
function receipt(reset = false) {
  return {
    requestId: id(90),
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...snapshot().flows[0]!, version: 2 } },
      {
        kind: "account",
        entity: { ...snapshot().accounts[0]!, balance: 900, version: 2 },
      },
      ...(reset
        ? []
        : [
            {
              kind: "occurrence-change",
              entity: { ...change, name: "Changed", version: 2 },
            },
          ]),
    ],
    deleted: reset
      ? [{ kind: "occurrence-change", id: change.id, version: 2 }]
      : [],
  };
}
function assertFrozen(value: unknown) {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) assertFrozen(child);
}

describe("occurrence mutation state", () => {
  it("distinguishes loading, ready, stale error, denial and retired scope in precedence order", () => {
    const initial = {
      closed: false,
      permission: "owner" as const,
      data: null,
      error: null,
    };
    expect(occurrenceCollectionStatus(initial)).toBe("loading");
    expect(occurrenceCollectionStatus({ ...initial, data: snapshot() })).toBe(
      "ready",
    );
    const failed = {
      ...initial,
      data: snapshot(),
      error: platformError("retry_later"),
    };
    expect(occurrenceCollectionStatus(failed)).toBe("error");
    expect(occurrenceCollectionStatus({ ...failed, permission: null })).toBe(
      "denied",
    );
    expect(
      occurrenceCollectionStatus({ ...failed, permission: null, closed: true }),
    ).toBe("closed");
  });
  it("retains display identity for lifecycle-only notifications and replaces changed financial context", () => {
    const original = optimisticOccurrenceRows(records(), [])[0]!;
    expect(retainOccurrenceView(null, null)).toBeNull();
    expect(retainOccurrenceView(null, original)).toBe(original);
    expect(retainOccurrenceView(original, null)).toBeNull();
    expect(retainOccurrenceView(original, { ...original, pending: [] })).toBe(
      original,
    );
    const pending = optimisticOccurrenceRows(records(), [
      { command: intent(), status: "saving" },
    ])[0]!;
    const equivalent = {
      ...pending,
      pending: structuredClone(pending.pending),
    };
    expect(retainOccurrenceView(pending, equivalent)).toBe(pending);
    for (const changed of [
      { ...original, data: snapshot() },
      { ...original, committed: [] },
      { ...original, pending: pending.pending },
      {
        ...pending,
        pending: [{ command: intent(), status: "uncertain" as const }],
      },
    ])
      expect(retainOccurrenceView(original, changed)).toBe(changed);
    expect(
      retainOccurrenceView(pending, {
        ...pending,
        pending: [{ command: intent(), status: "uncertain" }],
      }),
    ).not.toBe(pending);
  });
  it("retains a singleton complete snapshot and keeps loading distinct from empty", () => {
    const initial = initialOccurrenceRecords(freeze(seed));
    expect(initial).toEqual({
      ...seed,
      readRevision: 7,
      rows: [],
      committed: [],
    });
    expect(optimisticOccurrenceRows(initial, [])).toEqual([]);
    const loaded = applyOccurrenceRead(initial, freeze(read()));
    expect(loaded.rows).toEqual([read()]);
    expect(initial.rows).toEqual([]);
    assertFrozen(loaded);
    const empty = { ...read(), flows: [], changes: [], openTransactions: [] };
    expect(applyOccurrenceRead(loaded, empty).rows).toEqual([empty]);
  });
  it("holds actual account/change/flow replies apart from complete data and read revisions", () => {
    const original = records();
    const raw = receipt();
    const committed = applyOccurrenceReceipt(freeze(original), raw);
    expect(committed.rows).toBe(original.rows);
    expect(committed).toMatchObject({
      readRevision: 7,
      scopeRevision: 8,
      committed: [raw],
    });
    expect(committed.rows[0]!.accounts[0]!.balance).toBe(1000);
    expect(committed.rows[0]!.changes[0]!.amount).toBe(0);
    expect(committed.rows[0]!.openTransactions).toEqual([payment()]);
    raw.entities[0]!.entity.version = 99;
    expect(committed.committed[0]!.entities[0]!.entity.version).toBe(2);
    assertFrozen(committed);
    expect(original.committed).toEqual([]);
  });
  it("retains exact reset deletion identity without erasing the old complete baseline", () => {
    const committed = applyOccurrenceReceipt(records(), freeze(receipt(true)));
    expect(committed.committed[0]!.deleted).toEqual([
      { kind: "occurrence-change", id: id(70), version: 2 },
    ]);
    expect(committed.rows[0]!.changes).toHaveLength(1);
    assertFrozen(committed);
  });
  it("sorts concurrent receipts while preserving the highest revision and deduplicating replay", () => {
    const newer = { ...receipt(), requestId: id(91), scopeRevision: 10 };
    const original = applyOccurrenceReceipt(records(), newer);
    const combined = applyOccurrenceReceipt(original, receipt());
    expect(combined.committed.map((row) => row.scopeRevision)).toEqual([8, 10]);
    expect(combined.scopeRevision).toBe(10);
    expect(applyOccurrenceReceipt(combined, receipt())).toBe(combined);
    expect(() =>
      applyOccurrenceReceipt(combined, { ...receipt(), scopeRevision: 9 }),
    ).toThrow("invalid_input");
    expect(original.committed).toHaveLength(1);
  });
  it("recognizes reordered receipt entities as the same replay while rejecting changed financial values", () => {
    const saved = receipt();
    saved.entities.push({
      kind: "account",
      entity: {
        ...snapshot().accounts[0]!,
        id: id(5),
        balance: 700,
        version: 2,
      },
    });
    const original = applyOccurrenceReceipt(records(), saved);
    const reordered = { ...saved, entities: saved.entities.toReversed() };
    expect(applyOccurrenceReceipt(original, reordered)).toBe(original);
    const changed = structuredClone(reordered);
    const account = changed.entities.find(
      (row) => row.kind === "account" && row.entity.id === id(5),
    )!;
    if (!("balance" in account.entity))
      throw new Error("Expected synthetic account");
    account.entity.balance = 701;
    expect(() => applyOccurrenceReceipt(original, changed)).toThrow(
      "invalid_input",
    );
  });
  it("accepts only a complete read at or beyond the latest commit and retires covered receipts", () => {
    const committed = applyOccurrenceReceipt(records(), receipt());
    expect(() => applyOccurrenceRead(committed, read())).toThrow(
      "version_conflict",
    );
    const next = { ...read(), scopeRevision: 8, permission: "view" };
    const refreshed = applyOccurrenceRead(committed, next);
    expect(refreshed).toMatchObject({
      permission: "view",
      readRevision: 8,
      scopeRevision: 8,
      rows: [next],
      committed: [],
    });
    expect(applyOccurrenceReceipt(refreshed, receipt())).toBe(refreshed);
    expect(
      applyOccurrenceReceipt(refreshed, { ...receipt(), scopeRevision: 6 }),
    ).toBe(refreshed);
    expect(committed.committed).toHaveLength(1);
  });
  it("refuses malformed/foreign receipts and reads before retaining any data", () => {
    const original = records();
    expect(() => applyOccurrenceReceipt(original, {})).toThrow();
    const foreign = receipt(true);
    for (const row of foreign.entities) row.entity.budgetId = id(99);
    for (const row of foreign.entities)
      if (row.kind === "flow" && "schedules" in row.entity)
        for (const schedule of row.entity.schedules) schedule.budgetId = id(99);
    expect(() => applyOccurrenceReceipt(original, foreign)).toThrow(
      "invalid_input",
    );
    expect(() =>
      applyOccurrenceRead(original, {
        ...read(),
        budgetId: id(99),
        flows: [],
        changes: [],
        openTransactions: [],
        accounts: [],
        categories: [],
      }),
    ).toThrow("invalid_input");
    expect(() =>
      initialOccurrenceRecords({ ...seed, permission: null }),
    ).toThrow();
    expect(original.committed).toEqual([]);
  });
  it("clears complete, committed and pending presentation on denial and refuses resurrection", () => {
    const original = applyOccurrenceReceipt(records(), receipt());
    const revoked = revokeOccurrenceRecords(freeze(original));
    expect(revoked).toMatchObject({
      permission: null,
      rows: [],
      committed: [],
      scopeRevision: 8,
      readRevision: 7,
    });
    expect(applyOccurrenceReceipt(revoked, receipt())).toBe(revoked);
    expect(
      optimisticOccurrenceRows(revoked, [
        { command: intent(), status: "saving" },
      ]),
    ).toEqual([]);
    expect(
      optimisticOccurrenceRows({ ...original, permission: null }, []),
    ).toEqual([]);
    expect(() =>
      applyOccurrenceRead(revoked, { ...read(), scopeRevision: 8 }),
    ).toThrow("denied");
    assertFrozen(revoked);
  });
  it.each(["saving", "uncertain"] as const)(
    "keeps %s intent immutable and separate from persisted entities",
    (status) => {
      const original = records();
      const command = intent();
      const view = optimisticOccurrenceRows(original, [{ command, status }]);
      expect(view).toEqual([
        {
          data: original.rows[0],
          committed: [],
          pending: [{ command, status }],
        },
      ]);
      expect(view[0]!.data).toBe(original.rows[0]);
      expect(view[0]!.pending[0]!.command).not.toBe(command);
      expect(view[0]!.data.openTransactions[0]!.id).toBe(id(80));
      expect(view[0]!.data.flows[0]!.version).toBe(1);
      assertFrozen(view);
      expect(optimisticOccurrenceRows(original, [])[0]!.pending).toEqual([]);
      expect(
        optimisticOccurrenceRows(original, [
          { command: intent(true), status },
        ])[0]!.pending,
      ).toHaveLength(1);
    },
  );
  it("allows a new override context without inventing a stored identity", () => {
    const data = { ...read(), changes: [] };
    const command = occurrenceMutationIntent(
      { ...occurrenceIntentCommand(intent()), expectedVersion: null },
      null,
    );
    const state = applyOccurrenceRead(initialOccurrenceRecords(seed), data);
    const view = optimisticOccurrenceRows(state, [
      { command, status: "saving" },
    ]);
    expect(view[0]!.pending[0]!.command.baseline).toBeNull();
    expect(view[0]!.data.changes).toEqual([]);
  });
  it("suppresses a draft on view-only authority or a changed/missing parent or baseline", () => {
    const command = intent();
    for (const state of [
      { ...records(), permission: "view" as const },
      applyOccurrenceRead(initialOccurrenceRecords(seed), {
        ...read(),
        flows: [],
        changes: [],
        openTransactions: [],
      }),
      applyOccurrenceRead(initialOccurrenceRecords(seed), {
        ...read(),
        flows: read().flows.map((flow) => ({ ...flow, version: 2 })),
      }),
      applyOccurrenceRead(initialOccurrenceRecords(seed), {
        ...read(),
        changes: [{ ...change, amount: 50 }],
      }),
    ])
      expect(
        optimisticOccurrenceRows(state, [{ command, status: "saving" }])[0]!
          .pending,
      ).toEqual([]);
    const foreign = {
      ...command,
      budgetId: id(99),
      baseline: { ...change, budgetId: id(99) },
    };
    expect(
      optimisticOccurrenceRows(records(), [
        { command: foreign, status: "saving" },
      ])[0]!.pending,
    ).toEqual([]);
  });
  it("suppresses closed and absent schedules including independently archived history", () => {
    for (const kind of ["resolved", "deleted", "history", "missing"] as const) {
      const data = read();
      data.openTransactions = [];
      const archived = {
        ...history(),
        status:
          kind === "deleted" ? ("deleted" as const) : ("resolved" as const),
      };
      const full = { ...data, history: kind === "missing" ? [] : [archived] };
      if (kind === "resolved")
        full.flows[0]!.schedules[0]!.resolvedPositions = [1];
      if (kind === "deleted")
        full.flows[0]!.schedules[0]!.deletedPositions = [1];
      const command =
        kind === "missing"
          ? {
              ...intent(),
              scheduleId: id(99),
              baseline: { ...change, scheduleId: id(99) },
            }
          : intent();
      const state = applyOccurrenceRead(initialOccurrenceRecords(seed), full);
      expect(
        optimisticOccurrenceRows(state, [{ command, status: "saving" }])[0]!
          .pending,
      ).toEqual([]);
    }
  });
  it("does not reapply an old intent over a committed parent and preserves explicit committed context", () => {
    const committed = applyOccurrenceReceipt(records(), receipt());
    const view = optimisticOccurrenceRows(committed, [
      { command: intent(), status: "uncertain" },
    ]);
    expect(view[0]!.pending).toEqual([]);
    expect(view[0]!.committed).toBe(committed.committed);
    const other = {
      ...receipt(),
      entities: receipt().entities.map((entry) =>
        entry.kind === "flow" && "schedules" in entry.entity
          ? {
              ...entry,
              entity: {
                ...entry.entity,
                id: id(99),
                schedules: entry.entity.schedules.map((row) => ({
                  ...row,
                  flowId: id(99),
                })),
              },
            }
          : entry,
      ),
    };
    // A separate flow's reset receipt does not hide this flow's pending edit.
    other.entities = other.entities.filter(
      (entry) => entry.kind !== "occurrence-change",
    );
    other.deleted = [{ kind: "occurrence-change", id: id(98), version: 2 }];
    const independent = applyOccurrenceReceipt(records(), other);
    expect(
      optimisticOccurrenceRows(independent, [
        { command: intent(), status: "saving" },
      ])[0]!.pending,
    ).toHaveLength(1);
  });
});
