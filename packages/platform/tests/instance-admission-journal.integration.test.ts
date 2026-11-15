import { describe, expect, it, vi } from "vitest";
import { createBrowserInstanceAdmissionJournal } from "../src/instance-admission-journal.js";
import {
  authenticatedIntent,
  connection,
  create,
  intent,
  other,
  requestId,
  storageFixture,
  userId,
} from "./instance-admission-browser-fixture.js";

describe("project and identity scoped admission recovery journal", () => {
  it("captures storage enumeration before its caller replaces methods", () => {
    const h = storageFixture(),
      journal = createBrowserInstanceAdmissionJournal(
        h.storage,
        connection,
        null,
      );
    journal.put(intent);
    h.storage.key = vi.fn(() => null);
    expect(journal.read()).toEqual([intent]);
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
    ).toEqual([intent]);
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
    expect(second.read()).toEqual([{ ...intent, requestId: other }]);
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
    expect(journal.read()).toEqual([intent]);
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
    expect(journal.read()).toEqual([intent]);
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
