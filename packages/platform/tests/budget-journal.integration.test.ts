import { expect, it, vi } from "vitest";
import { budgetCommandSchema } from "@essential-budget/core";
import { createBrowserBudgetJournal } from "../src/budget-journal.js";
function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}
const command = budgetCommandSchema.parse({
  command: "budget.create",
  requestId: "00000000-0000-4000-8000-000000000001",
  input: { name: "Recovery", currency: "USD" },
});
if (command.command !== "budget.create")
  throw new Error("Invalid synthetic command");
it("retains each request separately across tabs and isolates project/account scopes", () => {
  const data = storage();
  const first = createBrowserBudgetJournal(data, {
    instance: "project:one",
    user: "one",
  });
  const second = createBrowserBudgetJournal(data, {
    instance: "project:one",
    user: "one",
  });
  const other = createBrowserBudgetJournal(data, {
    instance: "project:two",
    user: "one",
  });
  first.put(command);
  first.put(command);
  second.put({ ...command, requestId: "00000000-0000-4000-8000-000000000002" });
  expect(first.read()).toHaveLength(2);
  expect(other.read()).toEqual([]);
  expect(() =>
    first.put({
      ...command,
      input: {
        name: "Changed",
        currency: "USD",
        receiptsFirst: false,
        shareDetailsVisibleToAll: false,
      },
    }),
  ).toThrow();
  second.remove(command.requestId);
  expect(first.read()).toHaveLength(1);
});
it("preserves corrupt storage rather than silently dropping unknown writes", () => {
  const data = storage();
  const journal = createBrowserBudgetJournal(data, {
    instance: "scope",
    user: "one",
  });
  journal.put(command);
  const key = data.key(0)!;
  for (const raw of [
    "{",
    "{}",
    "x".repeat(16385),
    JSON.stringify({
      ...command,
      requestId: "00000000-0000-4000-8000-000000000002",
    }),
  ]) {
    data.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(data.getItem(key)).toBe(raw);
  }
  vi.spyOn(data, "getItem").mockReturnValue(null);
  expect(journal.read()).toEqual([]);
});

it("retains the exact sample locale, currency and start date across reload and isolates users", () => {
  const data = storage();
  const scope = { instance: "sample-project", user: "sample-owner" };
  const selected = budgetCommandSchema.parse({
    command: "budget.sample",
    requestId: command.requestId,
    input: {
      name: "Ejemplo",
      currency: "BHD",
      language: "es",
      startDate: "2028-02-29",
    },
  });
  if (selected.command !== "budget.sample")
    throw new Error("Invalid synthetic sample");
  const first = createBrowserBudgetJournal(data, scope);
  first.put(selected);
  const reloaded = createBrowserBudgetJournal(data, scope);
  expect(reloaded.read()).toEqual([selected]);
  expect(
    createBrowserBudgetJournal(data, {
      ...scope,
      user: "another-owner",
    }).read(),
  ).toEqual([]);
  expect(() =>
    reloaded.put({
      ...selected,
      input: {
        name: "Example",
        currency: "USD",
        language: "en",
        startDate: "2029-01-01",
      },
    }),
  ).toThrow();
  expect(reloaded.read()).toEqual([selected]);
  reloaded.remove(selected.requestId);
  expect(first.read()).toEqual([]);
});
