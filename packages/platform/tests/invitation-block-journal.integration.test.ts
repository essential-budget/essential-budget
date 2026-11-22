import { expect, it, vi } from "vitest";
import type { SessionContext } from "@essential-budget/core";
import { createBrowserInvitationBlockJournal } from "../src/invitation-block-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import {
  blockId as id,
  blockAdd,
  blockRemove,
} from "./invitation-blocks-fixture.js";

const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
const create = (storage: Storage) =>
  createBrowserInvitationBlockJournal(storage, reference, context);

it("preserves exact add/remove intent across reload, generation and independent tabs", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  const tab = createBrowserInvitationBlockJournal(storage, reference, {
    ...context,
    connectionId: id(92),
    generation: 2,
  });
  journal.put(blockAdd);
  journal.put(blockAdd);
  tab.put(blockRemove);
  expect(journal.read()).toEqual([blockAdd, blockRemove]);
  expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(blockAdd);
  expect(JSON.parse(storage.getItem(storage.key(1)!)!)).toEqual(blockRemove);
  tab.remove(blockAdd.requestId);
  expect(journal.read()).toEqual([blockRemove]);
  expect(create(storage).read()).toEqual([blockRemove]);
});
it("isolates identical targets and requests across projects, instances and users", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(blockAdd);
  for (const isolated of [
    createBrowserInvitationBlockJournal(storage, "b".repeat(20), context),
    createBrowserInvitationBlockJournal(storage, reference, {
      ...context,
      instanceId: id(92),
    }),
    createBrowserInvitationBlockJournal(storage, reference, {
      ...context,
      userId: id(3),
    }),
  ]) {
    expect(isolated.read()).toEqual([]);
    isolated.remove(blockAdd.requestId);
    expect(journal.read()).toEqual([blockAdd]);
  }
  expect(() =>
    createBrowserInvitationBlockJournal(storage, "invalid", context),
  ).toThrow();
  expect(() =>
    createBrowserInvitationBlockJournal(storage, reference, {
      ...context,
      mode: "local",
    }),
  ).toThrow();
  expect(() =>
    createBrowserInvitationBlockJournal(storage, reference, {
      ...context,
      userId: "invalid",
    }),
  ).toThrow();
});
it("captures the actual owner and refuses self-blocking even after caller context mutation", () => {
  const original = { ...context },
    storage = memoryStorage(),
    journal = createBrowserInvitationBlockJournal(storage, reference, original);
  original.userId = id(3);
  expect(() => journal.put({ ...blockAdd, blockedUserId: id(1) })).toThrow();
  journal.put({ ...blockAdd, blockedUserId: id(3) });
  expect(create(storage).read()).toEqual([
    { ...blockAdd, blockedUserId: id(3) },
  ]);
});
it("never replaces a request with another target, operation, reason, row or version", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(blockAdd);
  journal.put(blockRemove);
  for (const changed of [
    { ...blockAdd, blockedUserId: id(3) },
    { ...blockAdd, reason: null },
    { ...blockRemove, requestId: blockAdd.requestId },
    { ...blockRemove, blockId: id(801) },
    { ...blockRemove, expectedVersion: 2 },
  ])
    expect(() => journal.put(changed)).toThrow();
  expect(() =>
    journal.put(Object.assign({}, blockAdd, { token: "private" })),
  ).toThrow();
  expect(() =>
    journal.put(
      Object.assign({}, blockAdd, { blockedEmail: "private@example.invalid" }),
    ),
  ).toThrow();
  expect(() => journal.remove("invalid")).toThrow();
  expect(journal.read()).toEqual([blockAdd, blockRemove]);
});
it.each([
  "invalid-json",
  JSON.stringify({}),
  JSON.stringify({ ...blockAdd, blockedUserId: id(1) }),
  JSON.stringify({ ...blockAdd, requestId: id(1005) }),
  JSON.stringify({ ...blockAdd, reason: "flagged-budget" }),
  JSON.stringify({ ...blockAdd, actorId: id(1) }),
  JSON.stringify({ ...blockAdd, blockedBy: [id(2)] }),
  " ".repeat(4097),
])("surfaces corrupted durable intent without deleting it %#", (raw) => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(blockAdd);
  const key = storage.key(0)!;
  storage.setItem(key, raw);
  expect(() => journal.read()).toThrow();
  expect(storage.getItem(key)).toBe(raw);
});
it("does not import malformed unblock row identity or versions from durable storage", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  journal.put(blockRemove);
  const key = storage.key(0)!;
  for (const invalid of [
    { ...blockRemove, blockId: null },
    { ...blockRemove, expectedVersion: 0 },
  ]) {
    const raw = JSON.stringify(invalid);
    storage.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(storage.getItem(key)).toBe(raw);
  }
});
it("ignores other scopes and tolerates records removed before their read", () => {
  const storage = memoryStorage(),
    journal = create(storage);
  storage.setItem("unrelated", "invalid-json");
  expect(journal.read()).toEqual([]);
  journal.put(blockAdd);
  const get = storage.getItem.bind(storage);
  vi.spyOn(storage, "getItem").mockImplementation((key) =>
    key === "unrelated" ? get(key) : null,
  );
  expect(journal.read()).toEqual([]);
  expect(storage.getItem("unrelated")).toBe("invalid-json");
});
it("surfaces read, save and cleanup failures without losing exact intent", () => {
  const storage = memoryStorage(),
    journal = create(storage),
    failure = new Error("Synthetic storage unavailable");
  journal.put(blockAdd);
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    const spy = vi.spyOn(storage, method).mockImplementation(() => {
      throw failure;
    });
    expect(() =>
      method === "getItem"
        ? journal.read()
        : method === "setItem"
          ? journal.put(blockAdd)
          : journal.remove(blockAdd.requestId),
    ).toThrow(failure);
    spy.mockRestore();
    expect(journal.read()).toEqual([blockAdd]);
  }
});
