import { expect, it, vi } from "vitest";
import { createBrowserRestoreJournal } from "../src/restore-journal.js";
import {
  memoryStorage,
  restoreIntentFixture,
  id,
} from "./restore-setup-fixture.js";
it("keeps immutable admission and acknowledgement per request, group and user across tabs", () => {
  const data = memoryStorage(),
    f = restoreIntentFixture(),
    scope = { instance: "one", user: "one" };
  const first = createBrowserRestoreJournal(data, scope),
    second = createBrowserRestoreJournal(data, scope);
  first.put(f.intent);
  second.put({ ...f.intent, request: { ...f.request, requestId: id(30) } });
  first.acknowledge(f.intent, f.receipt);
  expect(second.put(f.intent)).toEqual(f.record);
  expect(first.read()).toHaveLength(2);
  for (const other of [
    { instance: "two", user: "one" },
    { instance: "one", user: "two" },
  ])
    expect(createBrowserRestoreJournal(data, other).read()).toEqual([]);
  expect(() => second.put({ ...f.intent, devicePreferences: null })).toThrow();
  expect(() =>
    second.acknowledge(f.intent, { ...f.receipt, jobId: id(31) }),
  ).toThrow();
  expect(() =>
    second.acknowledge(f.intent, { ...f.receipt, requestId: id(31) }),
  ).toThrow();
  expect(() =>
    second.remove({ ...f.intent, devicePreferences: null }),
  ).toThrow();
  expect(first.read()[0]).toEqual(f.record);
  second.remove(f.intent);
  expect(first.read()).toHaveLength(1);
  expect(() => first.acknowledge(f.intent, f.receipt)).toThrow();
});
it("refuses malformed or unavailable storage without deleting evidence or accepting secrets", () => {
  const data = memoryStorage(),
    f = restoreIntentFixture(),
    journal = createBrowserRestoreJournal(data, {
      instance: "one",
      user: "one",
    });
  journal.put(f.intent);
  const key = data.key(0)!;
  for (const raw of [
    "{",
    "{}",
    "x".repeat(16385),
    JSON.stringify({
      ...f.record,
      intent: { ...f.intent, passphrase: "synthetic secret" },
    }),
    JSON.stringify({
      ...f.record,
      intent: { ...f.intent, request: { ...f.request, requestId: id(40) } },
    }),
  ]) {
    data.setItem(key, raw);
    expect(() => journal.read()).toThrow(
      expect.objectContaining({ code: "recovery_storage" }),
    );
    expect(data.getItem(key)).toBe(raw);
  }
  data.clear();
  vi.spyOn(data, "setItem").mockImplementation(() => {
    throw new Error("Unavailable storage");
  });
  expect(() => journal.put(f.intent)).toThrow(
    expect.objectContaining({ code: "recovery_storage" }),
  );
  expect(journal.read()).toEqual([]);
});
