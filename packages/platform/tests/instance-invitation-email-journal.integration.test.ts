import { describe, expect, it, vi } from "vitest";
import { createBrowserInstanceInvitationEmailJournal } from "../src/instance-invitation-email-journal.js";
import { storageFixture, other } from "./instance-admission-browser-fixture.js";
import {
  scope,
  intent,
  request,
  receipt,
  original,
} from "./instance-invitation-email-browser-fixture.js";
function setup() {
  const h = storageFixture();
  return {
    ...h,
    journal: createBrowserInstanceInvitationEmailJournal(h.storage, scope),
  };
}
describe("scoped append-only invitation email recovery journal", () => {
  it("stores only exact digest intent and public outcomes; an original is immutable", () => {
    const h = setup();
    h.journal.put(intent);
    h.journal.put(intent);
    expect(h.values.size).toBe(1);
    expect(h.journal.read()).toEqual([original]);
    h.journal.observe(intent, receipt());
    h.journal.observe(intent, receipt());
    expect(h.values.size).toBe(2);
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
    for (const raw of h.values.values()) {
      expect(raw).not.toContain(request.token);
      expect(raw).not.toContain('"token"');
      expect(raw).not.toContain('"attemptToken"');
    }
  });
  it("keeps a later known outcome when another tab appends an older uncertain observation", () => {
    const h = setup(),
      otherTab = createBrowserInstanceInvitationEmailJournal(h.storage, scope);
    h.journal.put(intent);
    otherTab.put(intent);
    h.journal.observe(intent, receipt());
    otherTab.observe(intent, receipt("attempting"));
    otherTab.observe(intent, receipt("unknown"));
    expect(h.values.size).toBe(4);
    expect(h.journal.read()[0]?.receipt).toEqual(receipt());
    expect(otherTab.read()).toEqual(h.journal.read());
  });
  it("resolves an unknown original from a later read without replacing its intent", () => {
    const h = setup();
    h.journal.put(intent);
    h.journal.observe(intent, receipt("unknown"));
    h.journal.observe(intent, receipt("rejected"));
    expect(h.journal.read()).toEqual([
      { ...original, receipt: receipt("rejected") },
    ]);
    expect([...h.values.values()]).toContain(JSON.stringify(original));
  });
  it("separates project, instance and administrator namespaces", () => {
    const h = setup();
    h.journal.put(intent);
    for (const selected of [
      { ...scope, projectReference: "b".repeat(20) },
      { ...scope, actorId: other },
      { ...scope, instanceId: other },
    ]) {
      const journal = createBrowserInstanceInvitationEmailJournal(
        h.storage,
        selected,
      );
      expect(journal.read()).toEqual([]);
      journal.put(intent);
    }
    expect(h.values.size).toBe(4);
    expect(h.journal.read()).toEqual([original]);
  });
  it.each([
    null,
    {},
    { ...scope, projectReference: "bad" },
    { ...scope, sessionId: other },
  ])("refuses invalid scope %#", (value) => {
    expect(() =>
      createBrowserInstanceInvitationEmailJournal(
        storageFixture().storage,
        value,
      ),
    ).toThrow();
  });
  it("captures configuration and storage methods once", () => {
    const h = storageFixture(),
      selected = { ...scope },
      journal = createBrowserInstanceInvitationEmailJournal(
        h.storage,
        selected,
      );
    selected.actorId = other;
    h.storage.getItem = vi.fn(() => null);
    h.storage.setItem = vi.fn();
    h.storage.key = vi.fn(() => null);
    journal.put(intent);
    expect(journal.read()).toEqual([original]);
    expect(h.storage.setItem).not.toHaveBeenCalled();
  });
  it("refuses changed originals, missing originals, private and conflicting observations", () => {
    const h = setup();
    expect(() => h.journal.observe(intent, receipt())).toThrow();
    h.journal.put(intent);
    expect(() =>
      h.journal.put({ ...intent, recipient: "different@example.test" }),
    ).toThrow();
    for (const value of [
      null,
      { ...receipt(), actorId: other },
      { ...receipt(), token: request.token },
    ])
      expect(() => h.journal.observe(intent, value)).toThrow();
    h.journal.observe(intent, receipt());
    expect(() => h.journal.observe(intent, receipt("rejected"))).toThrow();
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
  });
  it.each(["invalid-json", "oversized", "wrong-scope", "wrong-key", "private"])(
    "fails closed on damaged scoped recovery: %s",
    (kind) => {
      const h = setup();
      h.journal.put(intent);
      const key = [...h.values.keys()][0]!;
      const value =
        kind === "invalid-json"
          ? "{"
          : kind === "oversized"
            ? " ".repeat(4097)
            : JSON.stringify(
                kind === "wrong-scope"
                  ? { ...original, scope: { ...scope, actorId: other } }
                  : kind === "wrong-key"
                    ? { ...original, intent: { ...intent, requestId: other } }
                    : { ...original, token: request.token },
              );
      h.values.set(key, value);
      expect(() => h.journal.read()).toThrow();
    },
  );
  it("ignores unrelated keys and observations removed during enumeration", () => {
    const h = storageFixture();
    h.values.set("unrelated", "private");
    const journal = createBrowserInstanceInvitationEmailJournal(
      h.storage,
      scope,
    );
    journal.put(intent);
    const key = [...h.values.keys()][1]!;
    vi.mocked(h.storage.getItem).mockImplementation((value) => {
      if (value === key) {
        h.values.delete(value);
        return null;
      }
      return h.values.get(value) ?? null;
    });
    expect(journal.read()).toEqual([]);
  });
  it("does not overwrite either observation when conflicting tabs wrote the same request", () => {
    const h = setup();
    h.journal.put(intent);
    h.journal.observe(intent, receipt());
    const acceptedKey = [...h.values.keys()].find((key) =>
      key.includes(":accepted:"),
    )!;
    h.values.set(
      acceptedKey.replace(":accepted:", ":rejected:"),
      JSON.stringify({ ...original, receipt: receipt("rejected") }),
    );
    expect(() => h.journal.read()).toThrow();
    expect(h.values.size).toBe(3);
  });
});
