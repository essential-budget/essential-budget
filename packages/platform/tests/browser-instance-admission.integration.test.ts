import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptedInstanceAdmissionRecord } from "@essential-budget/core";
import { createBrowserInstanceAdmission } from "../src/browser-instance-admission.js";
import { createBrowserInstanceAdmissionJournal } from "../src/instance-admission-journal.js";
import type { HostedAuthState } from "../src/hosted-auth.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  accessToken,
  authenticatedIntent,
  connection,
  create,
  existing,
  intent,
  other,
  receipt,
  reply,
  requestId,
  sessionId,
  storageFixture,
  userId,
} from "./instance-admission-browser-fixture.js";

const signedIn: HostedAuthState = {
  status: "authenticated",
  identity: { userId, sessionId, email: "member@example.test" },
};
const context = {
  mode: "hosted",
  connectionId: connection.id,
  generation: 1,
  instanceId: receipt.instanceId,
  userId,
};
const disposals: (() => void)[] = [];
function setup(initial: HostedAuthState = { status: "signed-out" }) {
  let state = initial;
  const listeners = new Set<() => void>(),
    storage = storageFixture();
  const auth = {
    getSnapshot: vi.fn(() => state),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    credentials: vi.fn(async () => ({ accessToken: accessToken(), userId })),
  };
  const fetch = vi.fn(async () => reply());
  const owner = createBrowserInstanceAdmission({
    connection,
    storage: storage.storage,
    auth,
    fetch,
  });
  disposals.push(() => owner.dispose());
  const journal = (actor: string | null = null) =>
    createBrowserInstanceAdmissionJournal(storage.storage, connection, actor);
  function seed(actor: string | null = null, accepted = true) {
    const original =
      actor === null ? intent : { ...authenticatedIntent, userId: actor };
    journal(actor).put(original);
    if (accepted)
      journal(actor).accept(original, { ...receipt, actorId: actor ?? userId });
  }
  return {
    ...storage,
    auth,
    fetch,
    owner,
    journal,
    seed,
    listeners,
    change(next: HostedAuthState) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
describe("selected-project admission composition", () => {
  it("owns anonymous creation then retires that owner after sign-in", async () => {
    const h = setup(),
      anonymous = h.owner.current();
    await expect(anonymous.join(create)).resolves.toEqual(receipt);
    expect(anonymous.getSnapshot().pending[0]?.receiptSaved).toBe(true);
    h.change(signedIn);
    expect(anonymous.getSnapshot().pending).toEqual([]);
    await expect(anonymous.retry(requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.owner.current()).not.toBe(anonymous);
    expect(h.journal().read()).toHaveLength(1);
    expect(h.auth.credentials).not.toHaveBeenCalled();
  });
  it("uses current credentials for existing accounts and retains the owner through same-session events", async () => {
    const h = setup(signedIn),
      owner = h.owner.current();
    await owner.join(existing);
    expect(h.auth.credentials).toHaveBeenCalledOnce();
    h.change({ ...signedIn });
    expect(h.owner.current()).toBe(owner);
    expect(() => h.owner.requireAccepted(requestId)).not.toThrow();
  });
  it("clears both matching receipt namespaces only after fresh membership completion", () => {
    const h = setup(signedIn);
    h.seed();
    h.seed(userId);
    const visible = h.owner.current();
    visible.recover();
    const complete = h.owner.prepareBootstrap({ userId, sessionId });
    expect(h.values.size).toBe(2);
    complete(context);
    expect(h.values.size).toBe(0);
    expect(visible.getSnapshot().pending).toEqual([]);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("does not clear receipts saved after bootstrap capture", () => {
    const h = setup(signedIn),
      complete = h.owner.prepareBootstrap({ userId, sessionId });
    h.seed();
    h.seed(userId);
    complete(context);
    expect(h.values.size).toBe(2);
    h.owner.prepareBootstrap({ userId, sessionId })(context);
    expect(h.values.size).toBe(0);
  });
  it("preserves unknown originals and another account's saved receipt", () => {
    const h = setup(signedIn);
    h.seed(null, false);
    h.seed(userId, false);
    h.seed(other);
    h.owner.prepareBootstrap({ userId, sessionId })(context);
    expect(h.values.size).toBe(3);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(() => h.owner.requireAccepted(requestId)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });
  it("retains an anonymous receipt for a different signed-in actor", () => {
    const h = setup(signedIn);
    h.journal().put(intent);
    h.journal().accept(intent, { ...receipt, actorId: other });
    h.owner.prepareBootstrap({ userId, sessionId })(context);
    expect(h.values.size).toBe(1);
  });
  it.each([
    { ...context, userId: other },
    { ...context, connectionId: other },
    { ...context, mode: "local" },
    null,
  ])("rejects foreign or malformed completion %#", (proof) => {
    const h = setup(signedIn);
    h.seed();
    h.owner.prepareBootstrap({ userId, sessionId })(proof);
    expect(h.values.size).toBe(1);
    expect(h.owner.getRecoveryError()).toBe(true);
  });
  it("does not treat a different instance as matching admission", () => {
    const h = setup(signedIn);
    h.seed();
    h.owner.prepareBootstrap({ userId, sessionId })({
      ...context,
      instanceId: other,
    });
    expect(h.values.size).toBe(1);
  });
  it("retains changed receipts between capture and membership completion", () => {
    const h = setup(signedIn);
    h.seed();
    const complete = h.owner.prepareBootstrap({ userId, sessionId });
    const key = [...h.values.keys()][0]!;
    h.values.set(
      key,
      JSON.stringify(
        acceptedInstanceAdmissionRecord(intent, {
          ...receipt,
          scopeRevision: 2,
        }),
      ),
    );
    complete(context);
    expect(h.values.size).toBe(1);
    expect(h.owner.getRecoveryError()).toBe(true);
  });
  it("reports storage read failure without attempting cleanup or replay", () => {
    const h = setup(signedIn);
    h.seed();
    vi.mocked(h.storage.getItem).mockImplementation(() => {
      throw new Error("Synthetic read failure");
    });
    h.owner.prepareBootstrap({ userId, sessionId })(context);
    expect(h.owner.getRecoveryError()).toBe(true);
    expect(h.values.size).toBe(1);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("retains failed cleanup and retries that same captured receipt", () => {
    const h = setup(signedIn);
    h.seed();
    const complete = h.owner.prepareBootstrap({ userId, sessionId });
    vi.mocked(h.storage.removeItem).mockImplementationOnce(() => {
      throw new Error("Synthetic remove failure");
    });
    complete(context);
    expect(h.values.size).toBe(1);
    expect(h.owner.getRecoveryError()).toBe(true);
    complete(context);
    expect(h.values.size).toBe(0);
    expect(h.owner.getRecoveryError()).toBe(false);
  });
  it("accepts removal by another tab without recreating the receipt", () => {
    const h = setup(signedIn);
    h.seed(userId);
    const visible = h.owner.current();
    visible.recover();
    const complete = h.owner.prepareBootstrap({ userId, sessionId });
    h.journal(userId).remove(requestId);
    complete(context);
    expect(h.values.size).toBe(0);
    expect(visible.getSnapshot().pending).toEqual([]);
  });
  it.each(["sign-out", "session", "user", "checking", "dispose"])(
    "suppresses old completion after %s",
    (action) => {
      const h = setup(signedIn);
      h.seed();
      const complete = h.owner.prepareBootstrap({ userId, sessionId });
      if (action === "dispose") h.owner.dispose();
      else if (action === "sign-out") h.change({ status: "signed-out" });
      else if (action === "checking") h.change({ status: "checking" });
      else
        h.change({
          status: "authenticated",
          identity: {
            userId: action === "user" ? other : userId,
            sessionId: action === "session" ? other : sessionId,
            email: null,
          },
        });
      complete(context);
      expect(h.values.size).toBe(1);
    },
  );
  it("cancels late admission results when Auth changes", async () => {
    const h = setup(),
      delayed = deferredAuth<Response>();
    h.fetch.mockImplementationOnce(() => delayed.promise);
    const owner = h.owner.current(),
      pending = owner.join(create);
    await expect.poll(() => h.fetch.mock.calls.length).toBe(1);
    h.change(signedIn);
    delayed.resolve(reply());
    await expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.journal().read()).toEqual([{ version: 2, intent, receipt: null }]);
  });
  it("refuses checking Auth, unknown requests and mismatched bootstrap identity", () => {
    const h = setup({ status: "checking" });
    expect(() => h.owner.current()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    h.change({ status: "signed-out" });
    expect(() => h.owner.requireAccepted(requestId)).toThrow(
      expect.objectContaining({ code: "unauthenticated" }),
    );
    h.change(signedIn);
    expect(() => h.owner.requireAccepted("bad")).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(() =>
      h.owner.prepareBootstrap({ userId, sessionId: other }),
    ).toThrow(expect.objectContaining({ code: "cancelled" }));
  });
  it("captures Auth effect methods before caller replacement", async () => {
    const h = setup(signedIn);
    const credentials = h.auth.credentials;
    h.auth.getSnapshot = vi.fn(() => ({ status: "signed-out" }));
    h.auth.credentials = vi.fn(async () => {
      throw new Error("Replaced credential method");
    });
    await h.owner.current().join(existing);
    expect(credentials).toHaveBeenCalledOnce();
    expect(h.auth.credentials).not.toHaveBeenCalled();
  });
  it("preserves receipt recovery when acceptance validation cannot read storage", () => {
    const h = setup(signedIn);
    h.seed(userId);
    vi.mocked(h.storage.getItem).mockImplementation(() => {
      throw new Error("Synthetic read failure");
    });
    expect(() => h.owner.requireAccepted(requestId)).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(h.owner.getRecoveryError()).toBe(true);
    expect(h.values.size).toBe(1);
  });
  it("stops receipt cleanup if Auth changes while the journal is re-read", () => {
    const h = setup(signedIn);
    h.seed();
    const complete = h.owner.prepareBootstrap({ userId, sessionId });
    vi.mocked(h.storage.getItem).mockImplementationOnce((key) => {
      h.change({ status: "signed-out" });
      return h.values.get(key) ?? null;
    });
    complete(context);
    expect(h.values.size).toBe(1);
    expect(h.storage.removeItem).not.toHaveBeenCalled();
  });
  it("ignores synchronous Auth retirement during capture", () => {
    const h = setup(signedIn);
    h.seed();
    vi.mocked(h.storage.getItem).mockImplementationOnce((key) => {
      h.change({ status: "signed-out" });
      return h.values.get(key) ?? null;
    });
    h.owner.prepareBootstrap({ userId, sessionId })(context);
    expect(h.values.size).toBe(1);
    expect(h.storage.removeItem).not.toHaveBeenCalled();
  });
});
