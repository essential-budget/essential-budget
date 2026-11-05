import { expect, it, vi } from "vitest";
import { accountCommandSchema } from "@essential-budget/core";
import { createBrowserAccountJournal } from "../src/account-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const scope = { instance: "synthetic-project", user: "synthetic-user" };
const command = accountCommandSchema.parse({
  command: "account.create",
  requestId: id,
  budgetId: id,
  input: { name: "Cash", balance: 200 },
});
if (command.command !== "account.create")
  throw new Error("Invalid synthetic account creation");
it("isolates exact requests across budgets, users and instances without replacing other tabs", () => {
  const storage = memoryStorage();
  const journal = createBrowserAccountJournal(storage, scope, id);
  const tab = createBrowserAccountJournal(storage, scope, id);
  journal.put(command);
  journal.put(command);
  tab.put({ ...command, requestId: other });
  expect(journal.read()).toEqual([command, { ...command, requestId: other }]);
  expect(createBrowserAccountJournal(storage, scope, other).read()).toEqual([]);
  expect(
    createBrowserAccountJournal(
      storage,
      { ...scope, user: "another" },
      id,
    ).read(),
  ).toEqual([]);
  expect(
    createBrowserAccountJournal(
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
        balance: 200,
        description: null,
        iconName: null,
        type: "checking",
      },
    }),
  ).toThrow();
  expect(() => tab.put({ ...command, budgetId: other })).toThrow();
  expect(() => tab.remove("invalid")).toThrow();
  expect(() =>
    createBrowserAccountJournal(storage, scope, "invalid"),
  ).toThrow();
  expect(() =>
    tab.put(
      accountCommandSchema.parse({
        command: "account.create",
        requestId: other,
        budgetId: id,
        input: { name: "Cash", balance: 0, iconName: "x".repeat(16384) },
      }),
    ),
  ).toThrow();
  expect(journal.read()).toHaveLength(2);
  tab.remove(id);
  expect(journal.read()).toEqual([{ ...command, requestId: other }]);
});
it("preserves malformed, oversized, foreign and mismatched records for explicit recovery", () => {
  const storage = memoryStorage();
  const journal = createBrowserAccountJournal(storage, scope, id);
  journal.put(command);
  const key = storage.key(0)!;
  for (const raw of [
    "{",
    "{}",
    "x".repeat(16385),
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
