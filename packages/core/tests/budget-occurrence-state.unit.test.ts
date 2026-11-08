import { describe, expect, it } from "vitest";
import {
  initialBudgetOccurrenceRecords,
  applyBudgetOccurrenceRead,
  revokeBudgetOccurrenceRecords,
} from "../src/budget-occurrence-state.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import { snapshot, history, window } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const seed = { budgetId: id(20), permission: "owner", scopeRevision: 7 };
describe("retained complete occurrence records", () => {
  it("keeps an authorized entry distinct from a complete empty read", () => {
    const initial = initialBudgetOccurrenceRecords(freeze(seed));
    expect(initial).toEqual({ ...seed, data: null });
    expect(Object.isFrozen(initial)).toBe(true);
    const empty = {
      ...seed,
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
      openTransactions: [],
      history: [],
    };
    const ready = applyBudgetOccurrenceRead(initial, freeze(empty));
    expect(ready.data).toEqual(empty);
    expect(initial.data).toBeNull();
    expect(Object.isFrozen(ready.data?.history)).toBe(true);
  });
  it("copies and deeply freezes nested current and historical financial data", () => {
    const input = snapshot();
    input.history = [history()];
    const expectedProjection = projectBudgetOccurrences(input, window);
    const records = applyBudgetOccurrenceRead(
      initialBudgetOccurrenceRecords(seed),
      input,
    );
    expect(records.data).toEqual(input);
    expect(records.data).not.toBe(input);
    function assertFrozen(value: unknown) {
      if (value === null || typeof value !== "object") return;
      expect(Object.isFrozen(value)).toBe(true);
      const children: unknown[] = Object.values(value);
      for (const child of children) assertFrozen(child);
    }
    assertFrozen(records);
    input.flows[0]!.name = "Changed caller-owned label";
    input.history[0]!.accountSnapshot.name = "Changed caller-owned archive";
    expect(records.data?.flows[0]?.name).toBe("Synthetic current");
    expect(records.data?.history[0]?.accountSnapshot.name).not.toBe(
      "Changed caller-owned archive",
    );
    expect(() =>
      records.data!.history[0]!.transactionIds.push(id(999)),
    ).toThrow();
    const schedule = records.data!.flows[0]!.schedules[0]!;
    if (schedule.kind !== "monthly")
      throw new Error("Expected synthetic monthly schedule");
    expect(() => schedule.monthDays.push(31)).toThrow();
    expect(projectBudgetOccurrences(records.data!, window)).toEqual(
      expectedProjection,
    );
  });
  it("replaces complete snapshots monotonically with current authority", () => {
    const first = applyBudgetOccurrenceRead(
      initialBudgetOccurrenceRecords(seed),
      snapshot(),
    );
    const next = { ...snapshot(), permission: "edit", scopeRevision: 8 };
    const second = applyBudgetOccurrenceRead(first, next);
    expect(second).toMatchObject({
      permission: "edit",
      scopeRevision: 8,
      data: next,
    });
    expect(first.scopeRevision).toBe(7);
    expect(
      applyBudgetOccurrenceRead(second, { ...next, permission: "view" })
        .permission,
    ).toBe("view");
    expect(() => applyBudgetOccurrenceRead(second, snapshot())).toThrow(
      "version_conflict",
    );
    expect(() =>
      applyBudgetOccurrenceRead(
        initialBudgetOccurrenceRecords({ ...seed, scopeRevision: 9 }),
        next,
      ),
    ).toThrow("version_conflict");
  });
  it("clears retained data on revocation and cannot resurrect it with a late read", () => {
    const first = applyBudgetOccurrenceRead(
      initialBudgetOccurrenceRecords(seed),
      snapshot(),
    );
    const revoked = revokeBudgetOccurrenceRecords(freeze(first));
    expect(revoked).toEqual({
      budgetId: seed.budgetId,
      permission: null,
      scopeRevision: 7,
      data: null,
    });
    expect(Object.isFrozen(revoked)).toBe(true);
    expect(first.data).not.toBeNull();
    expect(() => applyBudgetOccurrenceRead(revoked, snapshot())).toThrow(
      "denied",
    );
  });
  it("rejects malformed entry metadata and incomplete or foreign snapshots", () => {
    for (const input of [
      null,
      {},
      { ...seed, scopeRevision: -1 },
      { ...seed, permission: null },
      { ...seed, userId: id(1) },
    ])
      expect(() => initialBudgetOccurrenceRecords(input)).toThrow();
    const first = initialBudgetOccurrenceRecords(seed);
    for (const input of [null, {}, { ...snapshot(), history: undefined }])
      expect(() => applyBudgetOccurrenceRead(first, input)).toThrow();
    expect(() =>
      applyBudgetOccurrenceRead(first, {
        budgetId: id(21),
        permission: "view",
        scopeRevision: 7,
        accounts: [],
        categories: [],
        flows: [],
        changes: [],
        openTransactions: [],
        history: [],
      }),
    ).toThrow("invalid_input");
    expect(first.data).toBeNull();
  });
});
