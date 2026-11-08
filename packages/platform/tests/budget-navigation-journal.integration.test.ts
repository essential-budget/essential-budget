import { describe, expect, it, vi } from "vitest";
import { budgetNavigationCommandSchema } from "@essential-budget/core/budget-navigation";
import { createBrowserBudgetNavigationJournal } from "../src/budget-navigation-journal.js";
import { memoryBrowserStorage } from "./browser-auth-fixture.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const scope = { instance: "synthetic-instance", user: "synthetic-person" };
const selection = budgetNavigationCommandSchema.parse({
  command: "budget.select",
  requestId: id(1),
  expectedVersion: 2,
  budgetId: id(20),
});
const ordering = budgetNavigationCommandSchema.parse({
  command: "budget.reorder",
  requestId: id(2),
  expectedVersion: 2,
  orderedBudgetIds: [id(20), id(21)],
});
function storage(): Storage {
  const base = memoryBrowserStorage();
  return {
    ...base,
    get length() {
      return base.values.size;
    },
    key: (index) => [...base.values.keys()][index] ?? null,
    clear: () => base.values.clear(),
  };
}
describe("durable personal navigation browser journal", () => {
  it("keeps distinct tab requests and exact versions across reload, isolated by instance and user", () => {
    const data = storage();
    const first = createBrowserBudgetNavigationJournal(data, scope),
      second = createBrowserBudgetNavigationJournal(data, scope);
    first.put(selection);
    first.put(selection);
    second.put(ordering);
    expect(createBrowserBudgetNavigationJournal(data, scope).read()).toEqual([
      selection,
      ordering,
    ]);
    expect(
      createBrowserBudgetNavigationJournal(data, {
        ...scope,
        user: "another-person",
      }).read(),
    ).toEqual([]);
    expect(
      createBrowserBudgetNavigationJournal(data, {
        ...scope,
        instance: "another-instance",
      }).read(),
    ).toEqual([]);
    expect(() => first.put({ ...selection, expectedVersion: 3 })).toThrow();
    expect(() => first.remove("../another-key")).toThrow();
    second.remove(selection.requestId);
    expect(first.read()).toEqual([ordering]);
    expect(data.length).toBe(1);
  });
  it("preserves malformed, oversized and mismatched records for a visible recovery error", () => {
    const data = storage(),
      journal = createBrowserBudgetNavigationJournal(data, scope);
    journal.put(selection);
    const key = data.key(0)!;
    for (const raw of [
      "{",
      "{}",
      " ".repeat(4 * 1024 * 1024) + JSON.stringify(selection),
      JSON.stringify({ ...selection, requestId: id(3) }),
    ]) {
      data.setItem(key, raw);
      expect(() => journal.read()).toThrow();
      expect(data.getItem(key)).toBe(raw);
    }
  });
  it("does not write a command too large for its guarded replay parser", () => {
    const data = storage(),
      journal = createBrowserBudgetNavigationJournal(data, scope);
    const command = budgetNavigationCommandSchema.parse({
      ...ordering,
      orderedBudgetIds: Array.from({ length: 110000 }, (_, index) =>
        id(index + 1000),
      ),
    });
    expect(() => journal.put(command)).toThrow();
    expect(data.length).toBe(0);
  });
  it("tolerates another tab removing a captured key and leaves storage failures visible", () => {
    const data = storage(),
      journal = createBrowserBudgetNavigationJournal(data, scope);
    journal.put(selection);
    vi.spyOn(data, "getItem").mockReturnValueOnce(null);
    expect(journal.read()).toEqual([]);
    vi.spyOn(data, "setItem").mockImplementationOnce(() => {
      throw new Error("synthetic storage unavailable");
    });
    expect(() => journal.put(ordering)).toThrow();
    expect(journal.read()).toEqual([selection]);
  });
});
