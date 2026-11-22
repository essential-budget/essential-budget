import { describe, expect, it, vi } from "vitest";
import { createBrowserInstanceMemberResetIssueJournal as create } from "../src/instance-member-reset-issue-journal.js";
import { instanceMemberResetIssueRecordKey as recordKey } from "../src/instance-member-reset-issue-record-key.js";
import {
  resetIssue as intent,
  resetIssueReceipt as receipt,
} from "./instance-member-reset-fixture.js";
import { storageFixture, other } from "./instance-admission-browser-fixture.js";

const scope = {
    projectReference: "a".repeat(20),
    instanceId: receipt.instanceId,
    actorId: receipt.actorId,
  },
  original = { version: 1, scope, intent, receipt: null },
  observed = { ...original, receipt },
  prefix = `essential-budget:instance-member-reset-issue:v1:${scope.projectReference}:${scope.instanceId}:${scope.actorId}:`;
function setup() {
  const f = storageFixture();
  return { ...f, journal: create(f.storage, scope) };
}
function expectCode(action: () => unknown, code: string) {
  try {
    action();
    throw new Error("Expected sanitized failure");
  } catch (failure) {
    expect(failure).toEqual({
      code,
      parameters: {},
      retryable: code === "retry_later",
    });
  }
}

describe("durable exact reset issuance journal", () => {
  it("persists a deeply immutable original before an append-only historical receipt", () => {
    const f = setup();
    f.journal.put(intent);
    f.journal.put(intent);
    expect(f.values.size).toBe(1);
    expect(f.journal.read()).toEqual([original]);
    f.journal.observe(intent, receipt);
    f.journal.observe(intent, receipt);
    f.journal.put(intent);
    const records = f.journal.read();
    expect(records).toEqual([observed]);
    expect(f.values.size).toBe(2);
    expect([...f.values.values()]).toContain(JSON.stringify(original));
    for (const item of [
      records,
      records[0],
      records[0]?.scope,
      records[0]?.intent,
      records[0]?.intent.target,
      records[0]?.receipt,
      records[0]?.receipt?.target,
    ])
      expect(Object.isFrozen(item)).toBe(true);
    for (const raw of f.values.values()) {
      expect(raw).not.toContain('"token"');
      expect(raw).not.toContain('"password"');
      expect(raw).not.toContain('"sessionId"');
    }
  });
  it("recovers the original after reload and preserves it when another tab stores an older observation", () => {
    const f = setup();
    f.journal.put(intent);
    const second = create(f.storage, scope);
    expect(second.read()).toEqual([original]);
    second.observe(intent, receipt);
    f.journal.put(intent);
    expect(f.journal.read()).toEqual([observed]);
    expect(create(f.storage, scope).read()).toEqual([observed]);
  });
  it("keeps different requests for one target separate without claiming either is still active", () => {
    const f = setup(),
      next = { ...intent, requestId: other, tokenDigest: "cd".repeat(32) };
    f.journal.put(intent);
    f.journal.observe(intent, receipt);
    f.journal.put(next);
    f.journal.observe(next, {
      ...receipt,
      requestId: other,
      resetId: other,
      scopeRevision: 2,
    });
    expect(f.journal.read()).toHaveLength(2);
    expect(f.journal.read()[0]).toEqual(observed);
    expect(f.values.size).toBe(4);
  });
  it("isolates project, instance and actor and ignores unrelated private keys", () => {
    const f = setup();
    f.values.set("unrelated", "private");
    f.journal.put(intent);
    for (const selected of [
      { ...scope, projectReference: "b".repeat(20) },
      { ...scope, instanceId: other },
      { ...scope, actorId: other },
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
    { ...scope, projectReference: "bad" },
    { ...scope, sessionId: other },
  ])("refuses invalid recovery scope %#", (selected) => {
    expectCode(
      () => create(storageFixture().storage, selected),
      "invalid_input",
    );
  });
  it("captures input scope and storage operations once", () => {
    const f = storageFixture(),
      selected = { ...scope },
      journal = create(f.storage, selected);
    selected.actorId = other;
    f.storage.getItem = vi.fn(() => null);
    f.storage.setItem = vi.fn();
    f.storage.key = vi.fn(() => null);
    journal.put(intent);
    expect(journal.read()).toEqual([original]);
    expect(f.storage.setItem).not.toHaveBeenCalled();
  });
  it("refuses malformed/private intent, missing originals and contradictory observations", () => {
    const f = setup();
    expectCode(() => f.journal.observe(intent, receipt), "invalid_input");
    for (const input of [
      null,
      { ...intent, token: "private" },
      { ...intent, password: "private" },
    ])
      expectCode(() => f.journal.put(input), "invalid_input");
    expect(f.values.size).toBe(0);
    f.journal.put(intent);
    expectCode(
      () => f.journal.put({ ...intent, tokenDigest: "cd".repeat(32) }),
      "duplicate_request_mismatch",
    );
    for (const value of [
      null,
      { ...receipt, actorId: other },
      { ...receipt, token: "private" },
    ])
      expectCode(() => f.journal.observe(intent, value), "invalid_input");
    f.journal.observe(intent, receipt);
    expectCode(
      () => f.journal.observe(intent, { ...receipt, scopeRevision: 2 }),
      "duplicate_request_mismatch",
    );
    expect(f.journal.read()).toEqual([observed]);
  });
  it.each(["json", "oversized", "scope", "key", "private", "digest"])(
    "refuses damaged stored %s without exposing it",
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
                  ? { ...original, scope: { ...scope, actorId: other } }
                  : kind === "key"
                    ? { ...original, intent: { ...intent, requestId: other } }
                    : kind === "digest"
                      ? {
                          ...original,
                          intent: { ...intent, tokenDigest: "cd".repeat(32) },
                        }
                      : { ...original, token: "private" },
              ),
      );
      expectCode(() => f.journal.read(), "invalid_input");
    },
  );
  it("refuses orphan receipts and preserves their evidence", () => {
    const f = setup();
    f.values.set(prefix + recordKey(observed), JSON.stringify(observed));
    expectCode(() => f.journal.read(), "invalid_input");
    expect(f.values.size).toBe(1);
  });
  it("does not discard a conflict when concurrent tabs passed their separate pre-write reads", () => {
    const f = storageFixture(),
      second = create(f.storage, scope);
    const changed = { ...intent, tokenDigest: "cd".repeat(32) };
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
    expect([...f.values.values()]).toContain(JSON.stringify(original));
    expectCode(() => second.read(), "invalid_input");
  });
  it("retains both conflicting concurrent receipts even when their request and reset IDs match", () => {
    const f = setup();
    f.journal.put(intent);
    f.journal.observe(intent, receipt);
    const conflicting = {
      ...observed,
      receipt: { ...receipt, scopeRevision: 2 },
    };
    f.values.set(prefix + recordKey(conflicting), JSON.stringify(conflicting));
    expect(f.values.size).toBe(3);
    expectCode(() => f.journal.read(), "invalid_input");
  });
  it("merges receipt-before-intent enumeration and ignores entries removed during enumeration", () => {
    const f = setup();
    f.values.set(prefix + recordKey(observed), JSON.stringify(observed));
    f.values.set(prefix + recordKey(original), JSON.stringify(original));
    expect(f.journal.read()).toEqual([observed]);
    vi.mocked(f.storage.getItem).mockImplementation((key) => {
      if (key === prefix + recordKey(observed)) return null;
      return f.values.get(key) ?? null;
    });
    expect(f.journal.read()).toEqual([original]);
    vi.mocked(f.storage.key).mockReturnValue(null);
    expect(f.journal.read()).toEqual([]);
  });
  it.each(["read", "write", "enumerate", "length"])(
    "sanitizes storage %s failures and allows an explicit later retry",
    (kind) => {
      const f = setup();
      let fail = true;
      const failure = () => {
        if (fail) throw new Error("private storage diagnostics");
      };
      if (kind === "read")
        vi.mocked(f.storage.getItem).mockImplementation((key) => {
          failure();
          return f.values.get(key) ?? null;
        });
      if (kind === "write")
        vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
          failure();
          f.values.set(key, value);
        });
      if (kind === "enumerate") {
        f.values.set("unrelated", "private");
        vi.mocked(f.storage.key).mockImplementation((index) => {
          failure();
          return [...f.values.keys()][index] ?? null;
        });
      }
      if (kind === "length")
        Object.defineProperty(f.storage, "length", {
          get() {
            failure();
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
