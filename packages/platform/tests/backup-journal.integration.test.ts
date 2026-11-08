import { expect, it, vi } from "vitest";
import { createBrowserBackupJournal } from "../src/backup-journal.js";
function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { instance: "synthetic-one", user: "synthetic-user" },
  intent = { requestId: id(1), budgetId: id(2) };
it("preserves exact creation requests across tabs and all three scope boundaries", () => {
  const data = storage(),
    first = createBrowserBackupJournal(data, scope, id(2)),
    second = createBrowserBackupJournal(data, scope, id(2));
  first.put(intent);
  first.put(intent);
  second.put({ ...intent, requestId: id(3) });
  expect(first.read()).toEqual([intent, { ...intent, requestId: id(3) }]);
  for (const [scoped, budget] of [
    [{ ...scope, instance: "synthetic-two" }, id(2)],
    [{ ...scope, user: "second-user" }, id(2)],
    [scope, id(4)],
  ] as const)
    expect(createBrowserBackupJournal(data, scoped, budget).read()).toEqual([]);
  expect(() => first.put({ ...intent, budgetId: id(4) })).toThrow();
  second.remove(id(1));
  expect(first.read()).toEqual([{ ...intent, requestId: id(3) }]);
  expect(() => first.remove("invalid")).toThrow();
});
it("retains corrupt and mismatched records and does not overwrite them", () => {
  for (const raw of [
    "{broken",
    "x".repeat(1025),
    JSON.stringify({ ...intent, budgetId: id(4) }),
    JSON.stringify({ ...intent, requestId: id(5) }),
    JSON.stringify({ ...intent, passphrase: "synthetic" }),
  ]) {
    const data = storage(),
      journal = createBrowserBackupJournal(data, scope, id(2));
    journal.put(intent);
    const key = data.key(0)!;
    data.setItem(key, raw);
    expect(() => journal.read()).toThrow();
    expect(data.getItem(key)).toBe(raw);
    expect(() => journal.put(intent)).toThrow();
    expect(data.getItem(key)).toBe(raw);
  }
});
it("tolerates another tab removing a selected key and propagates storage refusal", () => {
  const data = storage(),
    journal = createBrowserBackupJournal(data, scope, id(2));
  journal.put(intent);
  vi.spyOn(data, "getItem").mockReturnValueOnce(null);
  expect(journal.read()).toEqual([]);
  vi.spyOn(data, "setItem").mockImplementation(() => {
    throw new Error("synthetic storage refusal");
  });
  expect(() => journal.put({ ...intent, requestId: id(3) })).toThrow();
  expect(journal.read()).toEqual([intent]);
});
