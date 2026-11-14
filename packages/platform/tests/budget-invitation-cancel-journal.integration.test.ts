import { expect, it, vi } from "vitest";
import type { SessionContext } from "@essential-budget/core";
import { createBrowserBudgetInvitationCancelJournal } from "../src/budget-invitation-cancel-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { invitationCancelCommand as command } from "./budget-sharing-invitations-fixture.js";

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserBudgetInvitationCancelJournal(
    storage,
    reference,
    context,
    id(20),
  );

it("retains exact minimal intent across reloads, generations and independent tabs", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    tab = createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      { ...context, connectionId: id(92), generation: 2 },
      id(20),
    );
  journal.put(command);
  journal.put(command);
  const other = { ...command, requestId: id(1001), invitationId: id(31) };
  tab.put(other);
  expect(journal.read()).toEqual([command, other]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(command);
  tab.remove(command.requestId);
  expect(journal.read()).toEqual([other]);
  expect(storage.getItem(storage.key(0)!)).toBe(JSON.stringify(other));
});
it("isolates identical invitation and request IDs across projects, instances, accounts and budgets", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  for (const isolated of [
    createBrowserBudgetInvitationCancelJournal(
      storage,
      "b".repeat(20),
      context,
      id(20),
    ),
    createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      { ...context, instanceId: id(92) },
      id(20),
    ),
    createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      { ...context, userId: id(2) },
      id(20),
    ),
    createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      context,
      id(21),
    ),
  ]) {
    expect(isolated.read()).toEqual([]);
    isolated.remove(command.requestId);
    expect(journal.read()).toEqual([command]);
  }
  expect(() => journal.put({ ...command, budgetId: id(21) })).toThrow();
  expect(() =>
    createBrowserBudgetInvitationCancelJournal(
      storage,
      "invalid",
      context,
      id(20),
    ),
  ).toThrow();
  expect(() =>
    createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      { ...context, mode: "local" },
      id(20),
    ),
  ).toThrow();
  expect(() =>
    createBrowserBudgetInvitationCancelJournal(
      storage,
      reference,
      context,
      "invalid",
    ),
  ).toThrow();
});
it("refuses replacing the same request with another cancellation intent", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  expect(() => journal.put({ ...command, invitationId: id(31) })).toThrow();
  expect(() => journal.put({ ...command, expectedVersion: 2 })).toThrow();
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
