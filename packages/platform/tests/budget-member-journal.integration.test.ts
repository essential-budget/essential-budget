import { expect, it, vi } from "vitest";
import {
  budgetMemberCommandSchema,
  type SessionContext,
} from "@essential-budget/core";
import { createBrowserBudgetMemberJournal } from "../src/budget-member-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const command = budgetMemberCommandSchema.parse({
  command: "budget-member.role.set",
  requestId: id(1000),
  budgetId: id(20),
  userId: id(2),
  expectedVersion: 1,
  role: "view",
});

it("retains exact intent across reloads, generations and tabs with independent request keys", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      context,
      id(20),
    );
  const tab = createBrowserBudgetMemberJournal(
    storage,
    reference,
    { ...context, generation: 2, connectionId: id(92) },
    id(20),
  );
  journal.put(command);
  journal.put(command);
  const leave = budgetMemberCommandSchema.parse({
    command: "budget-member.leave",
    requestId: id(1001),
    budgetId: id(20),
  });
  tab.put(leave);
  expect(journal.read()).toEqual([command, leave]);
  tab.remove(command.requestId);
  expect(journal.read()).toEqual([leave]);
  expect(storage.getItem(storage.key(0)!)).toBe(JSON.stringify(leave));
});
it("isolates identical restored identifiers across projects, instances, accounts and budgets", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      context,
      id(20),
    );
  journal.put(command);
  const isolated = [
    createBrowserBudgetMemberJournal(storage, "b".repeat(20), context, id(20)),
    createBrowserBudgetMemberJournal(
      storage,
      reference,
      { ...context, instanceId: id(92) },
      id(20),
    ),
    createBrowserBudgetMemberJournal(
      storage,
      reference,
      { ...context, userId: id(2) },
      id(20),
    ),
    createBrowserBudgetMemberJournal(storage, reference, context, id(21)),
  ];
  for (const other of isolated) {
    expect(other.read()).toEqual([]);
    other.remove(command.requestId);
    expect(journal.read()).toEqual([command]);
  }
  expect(() =>
    createBrowserBudgetMemberJournal(storage, "invalid", context, id(20)),
  ).toThrow();
  expect(() =>
    createBrowserBudgetMemberJournal(
      storage,
      reference,
      { ...context, mode: "local" },
      id(20),
    ),
  ).toThrow();
  expect(() =>
    createBrowserBudgetMemberJournal(storage, reference, context, "invalid"),
  ).toThrow();
});
it("cannot replace an unresolved command with a new target, budget, role or private fields", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      context,
      id(20),
    );
  journal.put(command);
  for (const patch of [
    { userId: id(3) },
    { budgetId: id(21) },
    { role: "edit" as const },
    { email: "private@example.invalid" },
    { accessToken: "private" },
  ])
    expect(() => journal.put({ ...command, ...patch })).toThrow();
  expect(journal.read()).toEqual([command]);
  expect(() => journal.remove("invalid")).toThrow();
});
it("preserves corrupt, oversized, foreign and mismatched records for recovery", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      context,
      id(20),
    );
  journal.put(command);
  const key = storage.key(0)!;
  for (const raw of [
    "{",
    "{}",
    "x".repeat(4097),
    JSON.stringify({ ...command, budgetId: id(21) }),
    JSON.stringify({ ...command, requestId: id(1001) }),
    JSON.stringify({ ...command, email: "private@example.invalid" }),
  ]) {
    storage.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(storage.getItem(key)).toBe(raw);
    expect(() => journal.put(command)).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  }
});
it("ignores unrelated storage and records removed by another tab during a read", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      context,
      id(20),
    );
  storage.setItem("unrelated", "private");
  journal.put(command);
  vi.spyOn(storage, "getItem").mockReturnValue(null);
  expect(journal.read()).toEqual([]);
});
it.each(["getItem", "setItem", "removeItem", "key"] as const)(
  "surfaces %s storage failure without claiming recovery or discarding existing intent",
  (method) => {
    const storage = memoryStorage(),
      journal = createBrowserBudgetMemberJournal(
        storage,
        reference,
        context,
        id(20),
      );
    journal.put(command);
    const failure = new Error("Synthetic storage unavailable");
    const spy = vi.spyOn(storage, method).mockImplementation(() => {
      throw failure;
    });
    if (method === "setItem")
      expect(() => journal.put(command)).toThrow(failure);
    else if (method === "removeItem")
      expect(() => journal.remove(command.requestId)).toThrow(failure);
    else expect(() => journal.read()).toThrow(failure);
    spy.mockRestore();
    expect(journal.read()).toEqual([command]);
  },
);
