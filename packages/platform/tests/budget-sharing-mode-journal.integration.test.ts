import { expect, it, vi } from "vitest";
import type {
  SessionContext,
  BudgetSharingModeCommand,
} from "@essential-budget/core";
import { createBrowserBudgetSharingModeJournal } from "../src/budget-sharing-mode-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
const command = {
  command: "budget-sharing-mode.set",
  requestId: id(4700),
  budgetId: id(20),
  mode: "personal",
  expectedVersion: 1,
  expectedScopeRevision: 7,
} satisfies BudgetSharingModeCommand;

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserBudgetSharingModeJournal(storage, reference, context, id(20));

it("retains exact minimal intent across reloads, generations and independent tabs", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    tab = createBrowserBudgetSharingModeJournal(
      storage,
      reference,
      { ...context, connectionId: id(92), generation: 2 },
      id(20),
    );
  journal.put(command);
  journal.put(command);
  const other = { ...command, requestId: id(1001), mode: "shared" as const };
  tab.put(other);
  expect(journal.read()).toEqual([command, other]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(command);
  tab.remove(command.requestId);
  expect(journal.read()).toEqual([other]);
  expect(storage.getItem(storage.key(0)!)).toBe(JSON.stringify(other));
});
it("isolates identical request IDs across projects, instances, accounts and budgets", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  for (const isolated of [
    createBrowserBudgetSharingModeJournal(
      storage,
      "b".repeat(20),
      context,
      id(20),
    ),
    createBrowserBudgetSharingModeJournal(
      storage,
      reference,
      { ...context, instanceId: id(92) },
      id(20),
    ),
    createBrowserBudgetSharingModeJournal(
      storage,
      reference,
      { ...context, userId: id(2) },
      id(20),
    ),
    createBrowserBudgetSharingModeJournal(storage, reference, context, id(21)),
  ]) {
    expect(isolated.read()).toEqual([]);
    isolated.remove(command.requestId);
    expect(journal.read()).toEqual([command]);
  }
  expect(() => journal.put({ ...command, budgetId: id(21) })).toThrow();
  expect(() =>
    createBrowserBudgetSharingModeJournal(storage, "invalid", context, id(20)),
  ).toThrow();
  expect(() =>
    createBrowserBudgetSharingModeJournal(
      storage,
      reference,
      { ...context, mode: "local" },
      id(20),
    ),
  ).toThrow();
  expect(() =>
    createBrowserBudgetSharingModeJournal(
      storage,
      reference,
      context,
      "invalid",
    ),
  ).toThrow();
});
it("refuses replacing the same request with another reviewed mode intent", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  expect(() => journal.put({ ...command, mode: "shared" as const })).toThrow();
  expect(() => journal.put({ ...command, expectedVersion: 2 })).toThrow();
  expect(() => journal.put({ ...command, expectedScopeRevision: 8 })).toThrow();
  expect(journal.read()).toEqual([command]);
  expect(() =>
    journal.put(Object.assign({}, command, { token: "private" })),
  ).toThrow();
  expect(() =>
    journal.put(
      Object.assign({}, command, { recipientEmail: "private@example.invalid" }),
    ),
  ).toThrow();
  expect(() => journal.remove("invalid")).toThrow();
  expect(journal.read()).toEqual([command]);
});
it.each([
  "invalid-json",
  JSON.stringify({}),
  JSON.stringify({ ...command, budgetId: id(21) }),
  JSON.stringify({ ...command, requestId: id(1001) }),
  JSON.stringify({ ...command, expectedVersion: 0 }),
  JSON.stringify({ ...command, expectedScopeRevision: -1 }),
  JSON.stringify({ ...command, mode: "public" }),
  JSON.stringify({ ...command, removedMembers: 0 }),
  JSON.stringify({ ...command, token: "private" }),
  JSON.stringify({ ...command, blocked: true }),
  " ".repeat(4097),
])(
  "surfaces malformed or foreign durable records instead of discarding them %#",
  (raw) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(command);
    const key = storage.key(0)!;
    storage.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("ignores unrelated records and tolerates records removed between enumeration and read", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  storage.setItem("unrelated", "invalid-json");
  expect(journal.read()).toEqual([]);
  journal.put(command);
  const get = storage.getItem.bind(storage);
  vi.spyOn(storage, "getItem").mockImplementation((key) =>
    key === "unrelated" ? get(key) : null,
  );
  expect(journal.read()).toEqual([]);
  expect(storage.getItem("unrelated")).toBe("invalid-json");
});
it("preserves underlying storage failures for the mutation owner to surface", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    failure = new Error("Synthetic storage unavailable");
  journal.put(command);
  const put = vi.spyOn(storage, "setItem").mockImplementation(() => {
    throw failure;
  });
  expect(() => journal.put(command)).toThrow(failure);
  put.mockRestore();
  const get = vi.spyOn(storage, "getItem").mockImplementation(() => {
    throw failure;
  });
  expect(() => journal.read()).toThrow(failure);
  get.mockRestore();
  const remove = vi.spyOn(storage, "removeItem").mockImplementation(() => {
    throw failure;
  });
  expect(() => journal.remove(command.requestId)).toThrow(failure);
  remove.mockRestore();
  expect(journal.read()).toEqual([command]);
});

it("returns detached intent without mutating stored commands through caller references", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    input = { ...command };
  journal.put(input);
  input.expectedScopeRevision = 8;
  const read = journal.read();
  read[0]!.mode = "shared";
  expect(journal.read()).toEqual([command]);
  expect(create(storage).read()).toEqual([command]);
});
