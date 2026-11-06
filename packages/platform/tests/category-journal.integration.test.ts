import { expect, it, vi } from "vitest";
import { categoryCommandSchema } from "@essential-budget/core";
import { createBrowserCategoryJournal } from "../src/category-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const scope = { instance: "synthetic-project", user: "synthetic-user" };
const command = categoryCommandSchema.parse({
  command: "category.create",
  requestId: id,
  budgetId: id,
  input: { name: "Cash", type: "expense" },
});
if (command.command !== "category.create")
  throw new Error("Invalid synthetic category creation");
it("isolates exact requests across budgets, users and instances without replacing other tabs", () => {
  const storage = memoryStorage();
  const journal = createBrowserCategoryJournal(storage, scope, id);
  const tab = createBrowserCategoryJournal(storage, scope, id);
  journal.put(command);
  journal.put(command);
  tab.put({ ...command, requestId: other });
  expect(journal.read()).toEqual([command, { ...command, requestId: other }]);
  expect(createBrowserCategoryJournal(storage, scope, other).read()).toEqual(
    [],
  );
  expect(
    createBrowserCategoryJournal(
      storage,
      { ...scope, user: "another" },
      id,
    ).read(),
  ).toEqual([]);
  expect(
    createBrowserCategoryJournal(
      storage,
      { ...scope, instance: "another" },
      id,
    ).read(),
  ).toEqual([]);
  expect(() =>
    tab.put({
      ...command,
      input: {
        name: "Changed",
        parentId: null,
        description: null,
        iconName: null,
        type: "expense",
      },
    }),
  ).toThrow();
  expect(() => tab.put({ ...command, budgetId: other })).toThrow();
  expect(() => tab.remove("invalid")).toThrow();
  expect(() =>
    createBrowserCategoryJournal(storage, scope, "invalid"),
  ).toThrow();
  expect(() =>
    tab.put(
      categoryCommandSchema.parse({
        command: "category.create",
        requestId: other,
        budgetId: id,
        input: {
          name: "Cash",
          type: "expense",
          iconName: "é".repeat(4 * 1024 * 1024),
        },
      }),
    ),
  ).toThrow();
  expect(journal.read()).toHaveLength(2);
  tab.remove(id);
  expect(journal.read()).toEqual([{ ...command, requestId: other }]);
});
it("preserves malformed, oversized, foreign and mismatched records for explicit recovery", () => {
  const storage = memoryStorage();
  const journal = createBrowserCategoryJournal(storage, scope, id);
  journal.put(command);
  const key = storage.key(0)!;
  for (const raw of [
    "{",
    "{}",
    "x".repeat(8 * 1024 * 1024 + 1),
    JSON.stringify({ ...command, budgetId: other }),
    JSON.stringify({ ...command, requestId: other }),
  ]) {
    storage.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  }
  vi.spyOn(storage, "getItem").mockReturnValue(null);
  expect(journal.read()).toEqual([]);
});

it("retains large reviewed child sets without the former small single-entity bound", () => {
  const storage = memoryStorage();
  const journal = createBrowserCategoryJournal(storage, scope, id);
  const edit = categoryCommandSchema.parse({
    command: "category.edit",
    requestId: other,
    budgetId: id,
    categoryId: id,
    expectedVersion: 1,
    input: {
      name: "Synthetic parent",
      description: null,
      iconName: null,
      type: "income",
      parentId: null,
    },
    children: Array.from({ length: 512 }, (_, index) => ({
      categoryId: `00000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
      expectedVersion: 1,
    })),
  });
  expect(JSON.stringify(edit).length).toBeGreaterThan(16384);
  journal.put(edit);
  expect(journal.read()).toEqual([edit]);
  journal.remove(other);
  expect(journal.read()).toEqual([]);
});
