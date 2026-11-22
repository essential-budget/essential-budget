import { describe, expect, it, vi } from "vitest";
import { createBrowserInstanceEmailConfigurationJournal as create } from "../src/instance-email-configuration-journal.js";
import { storageFixture, other } from "./instance-admission-browser-fixture.js";
import {
  scope,
  intent,
  request,
  receipt,
  original,
} from "./instance-email-configuration-browser-fixture.js";
import { instanceEmailConfigurationIntent } from "@essential-budget/core/instance-email-configuration";
function refuses(action: () => unknown, code: string) {
  try {
    action();
  } catch (error) {
    expect(error).toMatchObject({ code });
    return;
  }
  throw new Error("Expected structured refusal");
}
function setup() {
  const h = storageFixture();
  return { ...h, journal: create(h.storage, scope) };
}
describe("public-only durable configuration originals", () => {
  it("keeps separate immutable originals and receipts across tabs without credentials", () => {
    const h = setup(),
      otherTab = create(h.storage, scope);
    h.journal.put(intent);
    otherTab.put(intent);
    expect(h.values.size).toBe(1);
    expect(h.journal.read()).toEqual([original]);
    h.journal.observe(intent, receipt());
    otherTab.put(intent);
    otherTab.observe(intent, receipt());
    expect(h.values.size).toBe(2);
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
    expect(otherTab.read()).toEqual(h.journal.read());
    for (const raw of h.values.values())
      expect(raw).not.toMatch(
        /apiKey|username|password|credentialDigest|re_synthetic/,
      );
    expect([...h.values.values()]).toContain(JSON.stringify(original));
  });
  it("separates project, instance and administrator ownership", () => {
    const h = setup();
    h.journal.put(intent);
    for (const selected of [
      { ...scope, projectReference: "b".repeat(20) },
      { ...scope, actorId: other },
      { ...scope, instanceId: other },
    ]) {
      const journal = create(h.storage, selected);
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
  ])("rejects an invalid scope (%#)", (value) => {
    expect(() => create(storageFixture().storage, value)).toThrow();
  });
  it("captures scope and storage methods before later caller replacement", () => {
    const h = storageFixture(),
      selected = { ...scope },
      journal = create(h.storage, selected);
    selected.actorId = other;
    h.storage.getItem = vi.fn(() => null);
    h.storage.setItem = vi.fn();
    h.storage.key = vi.fn(() => null);
    journal.put(intent);
    expect(journal.read()).toEqual([original]);
    expect(h.storage.setItem).not.toHaveBeenCalled();
  });
  it("refuses conflicting, private and missing originals and never replaces a confirmed receipt", () => {
    const h = setup();
    expect(() => h.journal.observe(intent, receipt())).toThrow();
    h.journal.put(intent);
    refuses(
      () => h.journal.put({ ...intent, expectedVersion: 1 }),
      "duplicate_request_mismatch",
    );
    for (const value of [
      null,
      { ...receipt(), apiKey: "re_private" },
      { ...receipt(), actorId: other },
    ])
      expect(() => h.journal.observe(intent, value)).toThrow();
    h.journal.observe(intent, receipt());
    refuses(
      () =>
        h.journal.observe(intent, {
          ...receipt(),
          committedAt: "2026-11-16T12:00:01.000Z",
        }),
      "duplicate_request_mismatch",
    );
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
  });
  it("accepts the maximum public context without truncating its durable record", () => {
    const h = setup(),
      value = {
        ...request,
        configuration: {
          ...request.configuration,
          groupName: "界".repeat(120),
          appOrigin: "https://" + "a".repeat(1900) + ".example.test",
          provider: {
            provider: "smtp",
            sender: "sender@example.test",
            host: "mail.example.test",
            port: 465,
            security: "tls",
            username: "界".repeat(1024),
            password: "界".repeat(4096),
            timeoutMs: 10000,
          },
        },
      },
      publicIntent = instanceEmailConfigurationIntent(value);
    h.journal.put(publicIntent);
    h.journal.observe(publicIntent, receipt(value));
    expect(h.journal.read()[0]!.receipt).toEqual(receipt(value));
    for (const raw of h.values.values())
      expect(raw).not.toMatch(/username|password/);
  });
  it.each(["json", "oversized", "key", "scope", "private", "conflict"])(
    "refuses corrupt matching namespace data (%s)",
    (kind) => {
      const h = setup();
      h.journal.put(intent);
      const key = [...h.values.keys()][0]!;
      if (kind === "json") h.values.set(key, "{");
      if (kind === "oversized") h.values.set(key, " ".repeat(8193));
      if (kind === "key") {
        h.values.delete(key);
        h.values.set(key + ":forged", JSON.stringify(original));
      }
      if (kind === "scope")
        h.values.set(
          key,
          JSON.stringify({ ...original, scope: { ...scope, actorId: other } }),
        );
      if (kind === "private")
        h.values.set(key, JSON.stringify({ ...original, intent: request }));
      if (kind === "conflict")
        h.values.set(
          key.replace(":intent", ":receipt"),
          JSON.stringify({
            ...original,
            intent: { ...intent, expectedVersion: 1 },
            receipt: { ...receipt(), expectedVersion: 1, version: 2 },
          }),
        );
      refuses(() => h.journal.read(), "invalid_input");
    },
  );
  it("keeps unrelated corrupt records outside the selected namespace", () => {
    const h = setup();
    h.values.set("unrelated", "{");
    h.journal.put(intent);
    expect(h.journal.read()).toEqual([original]);
    const disappearing = vi.mocked(h.storage.getItem);
    disappearing.mockReturnValueOnce(null);
    expect(h.journal.read()).toEqual([]);
  });
  it("surfaces storage refusal before dispatch and preserves an original after receipt-save failure", () => {
    const h = setup(),
      set = vi.mocked(h.storage.setItem);
    set.mockImplementationOnce(() => {
      throw new Error("Synthetic storage refusal");
    });
    expect(() => h.journal.put(intent)).toThrow("Synthetic storage refusal");
    expect(h.values.size).toBe(0);
    h.journal.put(intent);
    set.mockImplementationOnce(() => {
      throw new Error("Synthetic receipt-save refusal");
    });
    expect(() => h.journal.observe(intent, receipt())).toThrow(
      "Synthetic receipt-save refusal",
    );
    expect(h.journal.read()).toEqual([original]);
    h.journal.observe(intent, receipt());
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
  });
});
