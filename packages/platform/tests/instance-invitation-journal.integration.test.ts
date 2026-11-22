import { expect, it, vi } from "vitest";
import { type SessionContext } from "@essential-budget/core";
import { createBrowserInstanceInvitationJournal } from "../src/instance-invitation-journal.js";
import { createBrowserNotificationReadJournal } from "../src/notification-read-journal.js";
import {
  instanceIssueCommand as issue,
  instanceRevokeCommand as revoke,
} from "./instance-invitation-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(3),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserInstanceInvitationJournal(storage, reference, context);
it("retains digest and revoke intent across reload and independent connection generations", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  const tab = createBrowserInstanceInvitationJournal(storage, reference, {
    ...context,
    connectionId: id(91),
    generation: 2,
  });
  journal.put(issue);
  journal.put(issue);
  tab.put(revoke);
  expect(create(storage).read()).toEqual([issue, revoke]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(issue);
  expect(Object.keys(JSON.parse(storage.getItem(storage.key(0)!)!))).toEqual([
    "command",
    "requestId",
    "tokenDigest",
  ]);
  tab.remove(issue.requestId);
  expect(journal.read()).toEqual([revoke]);
});
it("isolates projects, users, instances and unrelated recovery", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(issue);
  for (const other of [
    createBrowserInstanceInvitationJournal(storage, "b".repeat(20), context),
    createBrowserInstanceInvitationJournal(storage, reference, {
      ...context,
      userId: id(2),
    }),
    createBrowserInstanceInvitationJournal(storage, reference, {
      ...context,
      instanceId: id(4),
    }),
    createBrowserNotificationReadJournal(storage, reference, context),
  ]) {
    expect(other.read()).toEqual([]);
    other.remove(issue.requestId);
    expect(journal.read()).toEqual([issue]);
  }
  for (const [ref, scope] of [
    ["invalid", context],
    [reference, { ...context, mode: "local" }],
    [reference, { ...context, userId: "invalid" }],
  ] as const)
    expect(() =>
      createBrowserInstanceInvitationJournal(storage, ref, scope),
    ).toThrow();
});
it("captures the namespace and detaches command values", () => {
  const storage = memoryStorage(),
    scope = { ...context },
    input = { ...issue };
  const journal = createBrowserInstanceInvitationJournal(
    storage,
    reference,
    scope,
  );
  scope.userId = id(4);
  scope.instanceId = id(5);
  journal.put(input);
  input.tokenDigest = "ef".repeat(32);
  const result = journal.read();
  result[0]!.requestId = id(6);
  expect(create(storage).read()).toEqual([issue]);
  expect(
    createBrowserInstanceInvitationJournal(storage, reference, scope).read(),
  ).toEqual([]);
});
it.each([
  { ...issue, tokenDigest: "ef".repeat(32) },
  { ...revoke, requestId: issue.requestId },
])("refuses replacement of original issuance intent %#", (changed) => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(issue);
  expect(() => journal.put(changed)).toThrow();
  expect(journal.read()).toEqual([issue]);
});
it.each([
  { ...revoke, invitationId: id(901) },
  { ...revoke, expectedVersion: 2 },
])("refuses replacement of original revocation intent %#", (changed) => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(revoke);
  expect(() => journal.put(changed)).toThrow();
  expect(journal.read()).toEqual([revoke]);
});
it.each([
  "{",
  "null",
  "[]",
  "x".repeat(4097),
  '{"token":"synthetic-private"',
  JSON.stringify({ ...issue, requestId: id(9) }),
  JSON.stringify({ ...issue, actorId: id(1) }),
  JSON.stringify({ ...issue, token: "synthetic-private" }),
  JSON.stringify({ ...issue, password: "synthetic-private" }),
  JSON.stringify({ ...issue, tokenDigest: "bad" }),
  JSON.stringify({ ...issue, role: "administrator" }),
  JSON.stringify({ ...revoke, expectedVersion: 0 }),
  JSON.stringify({ ...issue, command: "instance-invitation.accept" }),
])(
  "preserves corrupt input without exposing raw material on refusal %#",
  (raw) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(issue);
    const key = storage.key(0)!;
    storage.setItem(key, raw);
    let error: unknown;
    try {
      journal.read();
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "invalid_input" });
    expect(String(error)).not.toContain("synthetic-private");
    expect(error).not.toHaveProperty("cause");
    expect(() => journal.put(issue)).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("rejects caller-owned token, password and authority fields before persistence", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  for (const extra of [
    { token: "synthetic-private" },
    { password: "synthetic-private" },
    { role: "administrator" },
    { instanceId: id(3) },
  ]) {
    expect(() =>
      Reflect.apply(journal.put, undefined, [{ ...issue, ...extra }]),
    ).toThrow();
    expect(storage.length).toBe(0);
  }
});
it("does not impose a total retained-command quota", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  for (let n = 0; n < 101; n++)
    journal.put({ ...issue, requestId: id(4000 + n) });
  expect(journal.read()).toHaveLength(101);
});
it("ignores unrelated storage and entries concurrently removed while reading", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  storage.setItem("unrelated", "{");
  journal.put(issue);
  expect(journal.read()).toEqual([issue]);
  const get = storage.getItem.bind(storage);
  vi.spyOn(storage, "getItem").mockImplementation((key) =>
    key === "unrelated" ? get(key) : null,
  );
  expect(journal.read()).toEqual([]);
  expect(storage.getItem("unrelated")).toBe("{");
});
it.each(["key", "getItem", "setItem", "removeItem"] as const)(
  "preserves intent when storage %s fails",
  (method) => {
    const storage = memoryStorage(),
      journal = create(storage);
    journal.put(issue);
    const key = storage.key(0)!,
      raw = storage.getItem(key);
    const fail = vi.spyOn(storage, method).mockImplementation(() => {
      throw new Error("Synthetic storage refusal");
    });
    expect(() =>
      method === "removeItem"
        ? journal.remove(issue.requestId)
        : method === "setItem"
          ? journal.put(revoke)
          : journal.read(),
    ).toThrow();
    fail.mockRestore();
    expect(storage.getItem(key)).toBe(raw);
  },
);
it("refuses invalid cleanup identifiers without dropping original intent", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(issue);
  expect(() => journal.remove("invalid")).toThrow();
  expect(journal.read()).toEqual([issue]);
});
