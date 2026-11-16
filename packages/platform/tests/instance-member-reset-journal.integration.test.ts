import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createBrowserInstanceMemberResetJournal as create } from "../src/instance-member-reset-journal.js";
import { instanceMemberResetRecordKey as recordKey } from "../src/instance-member-reset-record-key.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import {
  resetRecoveryId as id,
  resetRecoveryScope as scope,
  resetRecoveryIntent as intent,
  resetAbsent as absent,
  resetAttempting as attempting,
  resetCommitted as committed,
  resetRefused as refused,
  resetOriginal as original,
} from "./instance-member-reset-recovery-fixture.js";

const prefix = `essential-budget:instance-member-reset:v1:${scope.projectReference}:${scope.connectionId}:signed-out:`;
function setup() {
  const fixture = storageFixture();
  return { ...fixture, journal: create(fixture.storage, scope) };
}
function expectCode(
  action: () => unknown,
  code: "invalid_input" | "retry_later" | "duplicate_request_mismatch",
) {
  try {
    action();
    throw new Error("Expected sanitized failure");
  } catch (error) {
    expect(error).toEqual(platformError(code));
  }
}
describe("append-only member reset original journal", () => {
  it("persists exact originals and immutable outcomes without raw capabilities or passwords", () => {
    const f = setup();
    f.journal.put(intent);
    f.journal.put(intent);
    expect(f.values.size).toBe(1);
    expect(f.journal.read()).toEqual([original]);
    for (const outcome of [absent, attempting, committed])
      f.journal.observe(intent, outcome);
    f.journal.observe(intent, committed);
    f.journal.put(intent);
    const records = f.journal.read();
    expect(records).toEqual([{ ...original, outcome: committed }]);
    expect(f.values.size).toBe(4);
    for (const value of [
      records,
      records[0],
      records[0]?.scope,
      records[0]?.intent,
      records[0]?.outcome,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    for (const raw of f.values.values()) {
      expect(raw).not.toContain('"token"');
      expect(raw).not.toContain('"password"');
      expect(raw).not.toContain('"sessionId"');
    }
  });
  it.each([committed, refused])(
    "preserves $state across reloads and stale observations",
    (terminal) => {
      const f = setup();
      f.journal.put(intent);
      const second = create(f.storage, scope);
      second.observe(intent, terminal);
      f.journal.observe(intent, absent);
      f.journal.observe(intent, attempting);
      f.journal.put(intent);
      expect(create(f.storage, scope).read()).toEqual([
        { ...original, outcome: terminal },
      ]);
      expect(f.values.size).toBe(4);
    },
  );
  it("preserves different originals for one grant as distinct history", () => {
    const f = setup(),
      next = { ...intent, requestId: id(8) };
    f.journal.put(intent);
    f.journal.observe(intent, committed);
    f.journal.put(next);
    f.journal.observe(next, { ...absent, requestId: id(8) });
    expect(f.journal.read()).toEqual([
      { ...original, outcome: committed },
      { ...original, intent: next, outcome: { ...absent, requestId: id(8) } },
    ]);
  });
  it("isolates selected project, connection and account, including signed-out scope", () => {
    const f = setup();
    f.values.set("unrelated", "private");
    f.journal.put(intent);
    for (const selected of [
      { ...scope, projectReference: "b".repeat(20) },
      { ...scope, connectionId: id(8) },
      { ...scope, userId: id(8) },
    ]) {
      const journal = create(f.storage, selected);
      expect(journal.read()).toEqual([]);
      journal.put(intent);
    }
    expect(f.journal.read()).toEqual([original]);
    expect(f.values.size).toBe(5);
  });
  it.each([
    null,
    {},
    { ...scope, userId: undefined },
    { ...scope, connectionId: "bad" },
    { ...scope, sessionId: id(8) },
  ])("refuses invalid ownership scope %#", (selected) => {
    expectCode(
      () => create(storageFixture().storage, selected),
      "invalid_input",
    );
  });
  it("captures scope and storage effects instead of observing caller replacements", () => {
    const f = storageFixture(),
      selected = { ...scope },
      journal = create(f.storage, selected);
    selected.connectionId = id(8);
    f.storage.getItem = vi.fn(() => null);
    f.storage.setItem = vi.fn();
    f.storage.key = vi.fn(() => null);
    journal.put(intent);
    expect(journal.read()).toEqual([original]);
    expect(f.storage.setItem).not.toHaveBeenCalled();
  });
  it("requires the exact original before any observation and refuses private material", () => {
    const f = setup();
    expectCode(() => f.journal.observe(intent, absent), "invalid_input");
    for (const value of [
      null,
      { ...intent, token: "private" },
      { ...intent, password: "private" },
    ])
      expectCode(() => f.journal.put(value), "invalid_input");
    expect(f.values.size).toBe(0);
    f.journal.put(intent);
    expectCode(
      () => f.journal.put({ ...intent, tokenDigest: "ef".repeat(32) }),
      "duplicate_request_mismatch",
    );
    for (const value of [
      null,
      { ...committed, token: "private" },
      { ...committed, requestId: id(8) },
    ])
      expectCode(() => f.journal.observe(intent, value), "invalid_input");
    f.journal.observe(intent, committed);
    for (const outcome of [
      refused,
      { ...absent, instanceId: id(8) },
      { ...committed, committedAt: "2026-11-16T12:00:02.000Z" },
    ])
      expectCode(
        () => f.journal.observe(intent, outcome),
        "duplicate_request_mismatch",
      );
    expect(f.values.size).toBe(2);
  });
  it.each(["json", "oversized", "scope", "key", "digest", "private"])(
    "refuses corrupt %s entries without erasing evidence",
    (kind) => {
      const f = setup();
      f.journal.put(intent);
      const key = [...f.values.keys()][0]!;
      f.values.set(
        key,
        kind === "json"
          ? "{private"
          : kind === "oversized"
            ? " ".repeat(4097)
            : JSON.stringify(
                kind === "scope"
                  ? { ...original, scope: { ...scope, userId: id(8) } }
                  : kind === "key"
                    ? { ...original, intent: { ...intent, requestId: id(8) } }
                    : kind === "digest"
                      ? {
                          ...original,
                          intent: { ...intent, tokenDigest: "ef".repeat(32) },
                        }
                      : { ...original, password: "private" },
              ),
      );
      expectCode(() => f.journal.read(), "invalid_input");
      expect(f.values.size).toBe(1);
    },
  );
  it("rejects orphan outcomes even when their content address matches", () => {
    const f = setup(),
      record = { ...original, outcome: committed };
    f.values.set(prefix + recordKey(record), JSON.stringify(record));
    expectCode(() => f.journal.read(), "invalid_input");
    expect(f.values.size).toBe(1);
  });
  it("retains conflicting overlapping originals instead of overwriting either", () => {
    const f = storageFixture(),
      second = create(f.storage, scope),
      changed = { ...intent, tokenDigest: "ef".repeat(32) };
    let interleaved = false;
    vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
      if (!interleaved) {
        interleaved = true;
        second.put(changed);
      }
      f.values.set(key, value);
    });
    create(f.storage, scope).put(intent);
    expect(f.values.size).toBe(2);
    expectCode(() => second.read(), "invalid_input");
  });
  it("retains both contradictory terminal facts from overlapping tabs", () => {
    const f = setup();
    f.journal.put(intent);
    f.journal.observe(intent, committed);
    const contradictory = { ...original, outcome: refused };
    f.values.set(
      prefix + recordKey(contradictory),
      JSON.stringify(contradictory),
    );
    expect(f.values.size).toBe(3);
    expectCode(() => f.journal.read(), "invalid_input");
  });
  it("merges observations before originals and tolerates entries disappearing during enumeration", () => {
    const f = setup(),
      observed = { ...original, outcome: committed };
    f.values.set(prefix + recordKey(observed), JSON.stringify(observed));
    f.values.set(prefix + recordKey(original), JSON.stringify(original));
    expect(f.journal.read()).toEqual([observed]);
    vi.mocked(f.storage.getItem).mockImplementation((key) =>
      key === prefix + recordKey(observed) ? null : (f.values.get(key) ?? null),
    );
    expect(f.journal.read()).toEqual([original]);
    vi.mocked(f.storage.key).mockReturnValue(null);
    expect(f.journal.read()).toEqual([]);
  });
  it.each(["read", "write", "enumerate", "length"])(
    "sanitizes storage %s failure and permits an explicit retry",
    (kind) => {
      const f = setup();
      let fail = true;
      const check = () => {
        if (fail) throw new Error("private storage diagnostics");
      };
      if (kind === "read")
        vi.mocked(f.storage.getItem).mockImplementation((key) => {
          check();
          return f.values.get(key) ?? null;
        });
      if (kind === "write")
        vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
          check();
          f.values.set(key, value);
        });
      if (kind === "enumerate") {
        f.values.set("unrelated", "private");
        vi.mocked(f.storage.key).mockImplementation((index) => {
          check();
          return [...f.values.keys()][index] ?? null;
        });
      }
      if (kind === "length")
        Object.defineProperty(f.storage, "length", {
          get() {
            check();
            return f.values.size;
          },
        });
      expectCode(() => f.journal.put(intent), "retry_later");
      fail = false;
      f.journal.put(intent);
      expect(f.journal.read()).toEqual([original]);
    },
  );
});
