import { expect, it, vi } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  type SessionContext,
} from "@essential-budget/core";
import { createBrowserBudgetInvitationResponseJournal } from "../src/budget-invitation-response-journal.js";
import { createBrowserInvitationBlockJournal } from "../src/invitation-block-journal.js";
import { createBrowserBudgetInvitationBindJournal } from "../src/budget-invitation-write-journals.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import {
  responseCommand as command,
  blockedResponseCommand as blocked,
} from "./budget-invitation-response-fixture.js";

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserBudgetInvitationResponseJournal(storage, reference, context);
it("persists both response choices across reload, generation, connection and independent tabs", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  const tab = createBrowserBudgetInvitationResponseJournal(storage, reference, {
    ...context,
    connectionId: id(92),
    generation: 2,
  });
  journal.put(command);
  journal.put(command);
  tab.put(blocked);
  expect(journal.read()).toEqual([command, blocked]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(command);
  expect(JSON.parse(storage.getItem(storage.key(1)!)!)).toEqual(blocked);
  tab.remove(command.requestId);
  expect(journal.read()).toEqual([blocked]);
  expect(create(storage).read()).toEqual([blocked]);
});
it("isolates projects, instances, users and unrelated command journal kinds", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  for (const isolated of [
    createBrowserBudgetInvitationResponseJournal(
      storage,
      "b".repeat(20),
      context,
    ),
    createBrowserBudgetInvitationResponseJournal(storage, reference, {
      ...context,
      instanceId: id(92),
    }),
    createBrowserBudgetInvitationResponseJournal(storage, reference, {
      ...context,
      userId: id(3),
    }),
    createBrowserInvitationBlockJournal(storage, reference, context),
    createBrowserBudgetInvitationBindJournal(
      storage,
      reference,
      context,
      command.budgetId,
    ),
  ]) {
    expect(isolated.read()).toEqual([]);
    isolated.remove(command.requestId);
    expect(journal.read()).toEqual([command]);
  }
  expect(() =>
    createBrowserBudgetInvitationResponseJournal(storage, "invalid", context),
  ).toThrow();
  expect(() =>
    createBrowserBudgetInvitationResponseJournal(storage, reference, {
      ...context,
      mode: "local",
    }),
  ).toThrow();
  expect(() =>
    createBrowserBudgetInvitationResponseJournal(storage, reference, {
      ...context,
      userId: "invalid",
    }),
  ).toThrow();
});
it("captures the actual namespace before caller context mutation", () => {
  const storage = memoryStorage(),
    original = { ...context };
  const journal = createBrowserBudgetInvitationResponseJournal(
    storage,
    reference,
    original,
  );
  original.userId = id(3);
  original.instanceId = id(93);
  journal.put(command);
  expect(create(storage).read()).toEqual([command]);
  expect(
    createBrowserBudgetInvitationResponseJournal(
      storage,
      reference,
      original,
    ).read(),
  ).toEqual([]);
});
it.each([
  { budgetId: id(21) },
  { invitationId: id(31) },
  { expectedVersion: 2 },
  { expectedRole: "edit" as const },
  { action: "decline" as const, blockInviter: false },
  { action: "decline" as const, blockInviter: true },
])("refuses changed consent under the same request ID %#", (patch) => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  expect(() =>
    journal.put(
      budgetInvitationResponseCommandSchema.parse({ ...command, ...patch }),
    ),
  ).toThrow();
  expect(journal.read()).toEqual([command]);
});
it("binds a stored decline's private blocking choice", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(blocked);
  expect(() => journal.put({ ...blocked, blockInviter: false })).toThrow();
  expect(journal.read()).toEqual([blocked]);
});
it.each([
  "{",
  "null",
  "[]",
  "x".repeat(4097),
  JSON.stringify({ ...command, requestId: id(99) }),
  JSON.stringify({ ...command, actorId: id(1) }),
  JSON.stringify({ ...command, token: "private" }),
  JSON.stringify({ ...command, blockId: id(99) }),
  JSON.stringify({ ...command, blockInviter: true }),
  JSON.stringify({ ...command, expectedRole: "administrator" }),
  JSON.stringify({ ...command, expectedVersion: 0 }),
  JSON.stringify({ ...command, command: "budget-invitation.bind" }),
])("preserves corrupt, foreign or expanded records on refusal %#", (raw) => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  const key = storage.key(0)!;
  storage.setItem(key, raw);
  expect(() => journal.read()).toThrow();
  expect(storage.getItem(key)).toBe(raw);
  expect(() => journal.put(command)).toThrow();
  expect(storage.getItem(key)).toBe(raw);
});
it("detaches parsed commands and every read from caller mutations", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    input = { ...command };
  journal.put(input);
  input.expectedVersion = 2;
  const result = journal.read();
  result[0]!.expectedRole = "owner";
  result.splice(0, 1);
  expect(journal.read()).toEqual([command]);
});
it("ignores unrelated storage and records removed while reading", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  storage.setItem("synthetic-unrelated", "{");
  journal.put(command);
  expect(journal.read()).toEqual([command]);
  const get = storage.getItem.bind(storage);
  vi.spyOn(storage, "getItem").mockImplementation((key) =>
    key === "synthetic-unrelated" ? get(key) : null,
  );
  expect(journal.read()).toEqual([]);
  expect(storage.getItem("synthetic-unrelated")).toBe("{");
});
it.each(["key", "getItem", "setItem", "removeItem"] as const)(
  "exposes storage %s failure without silently dropping intent",
  (method) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(command);
    const key = storage.key(0)!,
      raw = storage.getItem(key);
    const fail = vi.spyOn(storage, method).mockImplementation(() => {
      throw new Error("Synthetic storage refusal");
    });
    expect(() =>
      method === "removeItem"
        ? journal.remove(command.requestId)
        : method === "setItem"
          ? journal.put(blocked)
          : journal.read(),
    ).toThrow();
    fail.mockRestore();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("rejects an invalid cleanup selector without touching durable intent", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  expect(() => journal.remove("invalid")).toThrow();
  expect(journal.read()).toEqual([command]);
});
