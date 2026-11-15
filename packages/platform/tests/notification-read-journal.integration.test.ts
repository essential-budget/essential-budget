import { expect, it, vi } from "vitest";
import {
  notificationReadCommandSchema,
  type SessionContext,
} from "@essential-budget/core";
import { createBrowserNotificationReadJournal } from "../src/notification-read-journal.js";
import { createBrowserBudgetInvitationResponseJournal } from "../src/budget-invitation-response-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { notificationReadCommand as command } from "./notification-read-fixture.js";

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserNotificationReadJournal(storage, reference, context);
const second = { ...command, requestId: id(2901) };
it("preserves exact original selection across reload, connection, generation and independent tabs", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  const tab = createBrowserNotificationReadJournal(storage, reference, {
    ...context,
    connectionId: id(92),
    generation: 2,
  });
  journal.put(command);
  journal.put(command);
  tab.put(second);
  expect(journal.read()).toEqual([command, second]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(command);
  tab.remove(command.requestId);
  expect(create(storage).read()).toEqual([second]);
});
it("isolates projects, instances, users and invitation-response recovery", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  for (const isolated of [
    createBrowserNotificationReadJournal(storage, "b".repeat(20), context),
    createBrowserNotificationReadJournal(storage, reference, {
      ...context,
      instanceId: id(92),
    }),
    createBrowserNotificationReadJournal(storage, reference, {
      ...context,
      userId: id(3),
    }),
    createBrowserBudgetInvitationResponseJournal(storage, reference, context),
  ]) {
    expect(isolated.read()).toEqual([]);
    isolated.remove(command.requestId);
    expect(journal.read()).toEqual([command]);
  }
  expect(() =>
    createBrowserNotificationReadJournal(storage, "invalid", context),
  ).toThrow();
  expect(() =>
    createBrowserNotificationReadJournal(storage, reference, {
      ...context,
      mode: "local",
    }),
  ).toThrow();
  expect(() =>
    createBrowserNotificationReadJournal(storage, reference, {
      ...context,
      userId: "invalid",
    }),
  ).toThrow();
});
it("captures namespace and detaches nested selections from supplied and returned values", () => {
  const storage = memoryStorage(),
    original = { ...context },
    input = structuredClone(command);
  const journal = createBrowserNotificationReadJournal(
    storage,
    reference,
    original,
  );
  original.userId = id(3);
  original.instanceId = id(93);
  journal.put(input);
  input.targets[0]!.expectedVersion = 2;
  const output = journal.read();
  output[0]!.targets.reverse();
  output[0]!.targets[0]!.notificationId = id(599);
  expect(create(storage).read()).toEqual([command]);
  expect(
    createBrowserNotificationReadJournal(storage, reference, original).read(),
  ).toEqual([]);
});
it.each([
  [command.targets[1]!, command.targets[0]!],
  [command.targets[0]!],
  [{ ...command.targets[0]!, notificationId: id(599) }, command.targets[1]!],
  [{ ...command.targets[0]!, expectedVersion: 2 }, command.targets[1]!],
])(
  "refuses changed order, targets or versions under the same request %#",
  (...targets) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(command);
    const changed = notificationReadCommandSchema.parse({
      ...command,
      targets,
    });
    expect(() => journal.put(changed)).toThrow();
    expect(journal.read()).toEqual([command]);
  },
);
it.each([
  "{",
  "null",
  "[]",
  "x".repeat(16385),
  JSON.stringify({ ...command, requestId: id(99) }),
  JSON.stringify({ ...command, actorId: id(1) }),
  JSON.stringify({ ...command, token: "private" }),
  JSON.stringify({ ...command, results: [] }),
  JSON.stringify({ ...command, targets: [] }),
  JSON.stringify({
    ...command,
    targets: [command.targets[0], command.targets[0]],
  }),
  JSON.stringify({ ...command, command: "budget-invitation.respond" }),
])(
  "preserves corrupt, foreign and expanded stored records on refusal %#",
  (raw) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(command);
    const key = storage.key(0)!;
    storage.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(() => journal.put(command)).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("retains full maximum-sized commands without imposing a total recovery-record quota", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  const input = {
    ...command,
    targets: Array.from({ length: 100 }, (_, n) => ({
      notificationId: id(1000 + n),
      expectedVersion: Number.MAX_SAFE_INTEGER,
    })),
  };
  for (let n = 0; n < 101; n++)
    journal.put({ ...input, requestId: id(3000 + n) });
  expect(journal.read()).toHaveLength(101);
  expect(journal.read()[0]).toEqual({ ...input, requestId: id(3000) });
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
  "exposes storage %s failures without deleting original intent",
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
          ? journal.put(second)
          : journal.read(),
    ).toThrow();
    fail.mockRestore();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("refuses invalid cleanup IDs while preserving original intent", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(command);
  expect(() => journal.remove("invalid")).toThrow();
  expect(journal.read()).toEqual([command]);
});
