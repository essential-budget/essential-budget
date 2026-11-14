import { describe, expect, it, vi } from "vitest";
import { timezoneCommandSchema } from "@essential-budget/core/timezone";
import { createBrowserTimezoneJournal } from "../src/timezone-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";

const scope = { instance: "synthetic-instance", user: "synthetic-person" };
const command = timezoneCommandSchema.parse({
  command: "timezone.set",
  requestId: "00000000-0000-4000-8000-000000000001",
  expectedVersion: 3,
  timezone: "America/New_York",
});
const other = { ...command, requestId: "00000000-0000-4000-8000-000000000002" };
describe("durable account timezone journal", () => {
  it("preserves exact tab requests across reload and isolates both account and instance", () => {
    const storage = memoryStorage();
    const first = createBrowserTimezoneJournal(storage, scope);
    first.put(command);
    first.put(command);
    createBrowserTimezoneJournal(storage, scope).put(other);
    expect(createBrowserTimezoneJournal(storage, scope).read()).toEqual([
      command,
      other,
    ]);
    expect(
      createBrowserTimezoneJournal(storage, {
        ...scope,
        user: "another-person",
      }).read(),
    ).toEqual([]);
    expect(
      createBrowserTimezoneJournal(storage, {
        ...scope,
        instance: "another-instance",
      }).read(),
    ).toEqual([]);
    expect(() => first.put({ ...command, expectedVersion: 4 })).toThrow();
    expect(() => first.remove("../another-record")).toThrow();
    first.remove(command.requestId);
    expect(first.read()).toEqual([other]);
  });
  it("leaves corrupt, oversized and mismatched records intact for visible recovery", () => {
    const storage = memoryStorage();
    const journal = createBrowserTimezoneJournal(storage, scope);
    journal.put(command);
    const key = storage.key(0)!;
    for (const raw of [
      "{",
      "{}",
      " ".repeat(8193),
      JSON.stringify(other),
      JSON.stringify({ ...command, userId: scope.user }),
    ]) {
      storage.setItem(key, raw);
      expect(() => journal.read()).toThrow();
      expect(storage.getItem(key)).toBe(raw);
    }
  });
  it("handles removed captured keys and refuses unsafe writes without hiding storage failures", () => {
    const storage = memoryStorage();
    const journal = createBrowserTimezoneJournal(storage, scope);
    journal.put(command);
    vi.spyOn(storage, "getItem").mockReturnValueOnce(null);
    expect(journal.read()).toEqual([]);
    const invalid = { ...other, userId: scope.user };
    expect(() => journal.put(invalid)).toThrow();
    vi.spyOn(storage, "setItem").mockImplementationOnce(() => {
      throw new Error("synthetic unavailable storage");
    });
    expect(() => journal.put(other)).toThrow();
    expect(journal.read()).toEqual([command]);
  });
});
