import {
  parseInstanceAdmissionRecord,
  acceptedInstanceAdmissionRecord,
} from "@essential-budget/core";
import { describe, expect, it, vi } from "vitest";
import { createBrowserInstanceAdmissionJournal } from "../src/instance-admission-journal.js";
import {
  authenticatedIntent,
  connection,
  create,
  intent,
  other,
  requestId,
  receipt,
  storageFixture,
  userId,
} from "./instance-admission-browser-fixture.js";

describe("project and identity scoped admission recovery journal", () => {
  it("reads a legacy original without rewriting it and preserves accepted receipts through reload and replay", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    const key = [...h.values.keys()][0]!,
      legacy = JSON.stringify(intent);
    h.values.set(key, legacy);
    expect(journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    journal.put(intent);
    expect(h.values.get(key)).toBe(legacy);
    journal.accept(intent, receipt);
    const confirmed = h.values.get(key);
    expect(
      createBrowserInstanceAdmissionJournal(h.storage, connection, null).read(),
    ).toEqual([acceptedInstanceAdmissionRecord(intent, receipt)]);
    journal.put(intent);
    journal.accept(intent, receipt);
    expect(h.values.get(key)).toBe(confirmed);
  });
  it("refuses receipt persistence without its exact original or over a different confirmed result", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    expect(() => journal.accept(intent, receipt)).toThrowError(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
    journal.put(intent);
    expect(() =>
      journal.accept({ ...intent, invitationId: other }, receipt),
    ).toThrowError(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
    expect(() =>
      journal.accept(intent, { ...receipt, requestId: other }),
    ).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    journal.accept(intent, receipt);
    expect(() =>
      journal.accept(intent, { ...receipt, actorId: other }),
    ).toThrowError(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
    expect(journal.read()).toEqual([
      acceptedInstanceAdmissionRecord(intent, receipt),
    ]);
  });
  it("retains the saved original when receipt persistence fails", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    const before = [...h.values];
    vi.mocked(h.storage.setItem).mockImplementation(() => {
      throw new Error("synthetic write failure");
    });
    expect(() => journal.accept(intent, receipt)).toThrow(
      "synthetic write failure",
    );
    expect([...h.values]).toEqual(before);
  });
  it("captures storage enumeration before its caller replaces methods", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    h.storage.key = vi.fn(() => null);
    expect(journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.storage.key).not.toHaveBeenCalled();
  });
  it("keeps original digest intent across reload, excluding password and raw capability", () => {
    const h = storageFixture();
    const journal = createBrowserInstanceAdmissionJournal(
      h.storage,
      connection,
      null,
    );
    expect(journal.read()).toEqual([]);
    journal.put(intent);
    journal.put(intent);
    expect(
      createBrowserInstanceAdmissionJournal(h.storage, connection, null).read(),
    ).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(JSON.stringify([...h.values])).not.toContain(create.password);
    expect(JSON.stringify([...h.values])).not.toContain(create.token);
    expect(Object.isFrozen(journal.read()[0])).toBe(true);
  });
  it("retains distinct concurrent-tab requests and removes only an explicitly named request", () => {
    const h = storageFixture(),
      first = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      ),
      second = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    first.put(intent);
    second.put({ ...intent, requestId: other });
    expect(first.read()).toHaveLength(2);
    first.remove(requestId);
    expect(second.read()).toEqual([
      parseInstanceAdmissionRecord({ ...intent, requestId: other }),
    ]);
    first.remove(requestId);
    expect(second.read()).toHaveLength(1);
  });
  it("isolates project, connection selection, anonymous enrollment and signed-in users", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    const auth = createBrowserInstanceAdmissionJournal(
      h.storage,
      connection,
      userId,
    );
    auth.put(authenticatedIntent);
    for (const [selected, user] of [
      [{ ...connection, id: other }, null],
      [{ ...connection, projectReference: "b".repeat(20) }, null],
      [connection, other],
    ] as const)
      expect(
        createBrowserInstanceAdmissionJournal(h.storage, selected, user).read(),
      ).toEqual([]);
    auth.remove(requestId);
    expect(journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
  });
  it("refuses replacing an original request with changed intent", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    expect(() => journal.put({ ...intent, invitationId: other })).toThrowError(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
    expect(journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
  });
  it.each([
    "syntax",
    "size",
    "key",
    "scope",
    "token",
    "password",
    "user",
    "mode",
  ])("rejects corrupt durable material (%s) without removing it", (failure) => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    const key = [...h.values.keys()][0]!;
    const changed =
      failure === "syntax"
        ? "{"
        : failure === "size"
          ? "x".repeat(4097)
          : JSON.stringify({
              ...intent,
              ...(failure === "key" ? { requestId: other } : {}),
              ...(failure === "scope"
                ? { projectReference: "b".repeat(20) }
                : {}),
              ...(failure === "token" ? { token: create.token } : {}),
              ...(failure === "password" ? { password: create.password } : {}),
              ...(failure === "user" ? { userId } : {}),
              ...(failure === "mode" ? { kind: "existing-account" } : {}),
            });
    h.values.set(key, changed);
    expect(() => journal.read()).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(h.values.get(key)).toBe(changed);
  });
  it("rejects cross-account and cross-mode writes before persistence", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        userId,
      );
    for (const value of [
      intent,
      { ...authenticatedIntent, userId: other },
      { ...authenticatedIntent, connectionId: other },
    ])
      expect(() => journal.put(value)).toThrowError(
        expect.objectContaining({ code: "invalid_input" }),
      );
    expect(h.values.size).toBe(0);
  });
  it("preserves storage failures and never claims a write or cleanup succeeded", () => {
    const h = storageFixture(),
      failure = new Error("synthetic storage unavailable");
    vi.mocked(h.storage.setItem).mockImplementation(() => {
      throw failure;
    });
    const journal = createBrowserInstanceAdmissionJournal(
      h.storage,
      connection,
      null,
    );
    expect(() => journal.put(intent)).toThrow(failure);
    vi.mocked(h.storage.getItem).mockImplementation(() => {
      throw failure;
    });
    expect(() => journal.put(intent)).toThrow(failure);
    vi.mocked(h.storage.removeItem).mockImplementation(() => {
      throw failure;
    });
    expect(() => journal.remove(requestId)).toThrow(failure);
  });
  it("rejects malformed scopes and removal identities", () => {
    const h = storageFixture();
    expect(() =>
      createBrowserInstanceAdmissionJournal(h.storage, null, null),
    ).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() =>
      createBrowserInstanceAdmissionJournal(h.storage, connection, "bad"),
    ).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    const journal = createBrowserInstanceAdmissionJournal(
      h.storage,
      connection,
      null,
    );
    expect(() => journal.remove("bad")).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(h.storage.removeItem).not.toHaveBeenCalled();
  });
});
