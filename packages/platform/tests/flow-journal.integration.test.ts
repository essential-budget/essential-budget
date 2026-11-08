import { expect, it, vi } from "vitest";
import { flowCommandSchema } from "@essential-budget/core";
import { createBrowserFlowJournal } from "../src/flow-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const scope = { instance: "synthetic-project", user: "synthetic-user" };
const command = flowCommandSchema.parse({
  command: "flow.create",
  requestId: id,
  budgetId: id,
  input: { name: "Cash", accountId: id, categoryId: id },
});
if (command.command !== "flow.create")
  throw new Error("Invalid synthetic flow creation");
it("isolates exact requests across budgets, users and instances without replacing other tabs", () => {
  const storage = memoryStorage();
  const journal = createBrowserFlowJournal(storage, scope, id);
  const tab = createBrowserFlowJournal(storage, scope, id);
  journal.put(command);
  journal.put(command);
  tab.put({ ...command, requestId: other });
  expect(journal.read()).toEqual([command, { ...command, requestId: other }]);
  expect(createBrowserFlowJournal(storage, scope, other).read()).toEqual([]);
  expect(
    createBrowserFlowJournal(storage, { ...scope, user: "another" }, id).read(),
  ).toEqual([]);
  expect(
    createBrowserFlowJournal(
      storage,
      { ...scope, instance: "another" },
      id,
    ).read(),
  ).toEqual([]);
  expect(() =>
    tab.put({
      ...command,
      input: {
        ...command.input,
        name: "Changed",
      },
    }),
  ).toThrow();
  expect(() => tab.put({ ...command, budgetId: other })).toThrow();
  expect(() => tab.remove("invalid")).toThrow();
  expect(() => createBrowserFlowJournal(storage, scope, "invalid")).toThrow();
  expect(() =>
    tab.put(
      flowCommandSchema.parse({
        command: "flow.create",
        requestId: other,
        budgetId: id,
        input: {
          name: "Cash",
          accountId: id,
          categoryId: id,
          bankDescription: "é".repeat(4 * 1024 * 1024),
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
  const journal = createBrowserFlowJournal(storage, scope, id);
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

it("retains a complete large schedule draft within the byte safety bound", () => {
  const storage = memoryStorage();
  const journal = createBrowserFlowJournal(storage, scope, id);
  const edit = flowCommandSchema.parse({
    command: "flow.update",
    requestId: other,
    budgetId: id,
    flowId: id,
    expectedVersion: 1,
    patch: {
      schedules: Array.from({ length: 512 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
        amount: index,
        timing: {
          kind: "one-time",
          oneTimeDate: "2024-02-29",
          endDate: null,
          startingPosition: 1,
        },
      })),
    },
  });
  expect(JSON.stringify(edit).length).toBeGreaterThan(16384);
  journal.put(edit);
  expect(journal.read()).toEqual([edit]);
  journal.remove(other);
  expect(journal.read()).toEqual([]);
});
