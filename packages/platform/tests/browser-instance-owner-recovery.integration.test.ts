import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { parseInstanceOwnerRecoveryRequest } from "@essential-budget/core/instance-owner-recovery";
import { createBrowserInstanceOwnerRecovery as create } from "../src/browser-instance-owner-recovery.js";
import { createBrowserSession } from "../src/browser-session.js";
import type { HostedAuthState } from "../src/hosted-auth.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import {
  browserConnection,
  authResponse,
  deferredAuth as deferred,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import {
  ownerRecoveryIntent as intent,
  ownerRecoveryReceipt as receipt,
  ownerRecoveryId as id,
} from "./instance-owner-recovery-fixture.js";
const credential = {
    projectReference: browserConnection.projectReference,
    managementToken: "synthetic-transient-proof",
  },
  lookup = {
    ...credential,
    command: "instance-owner-recovery.lookup",
    requestId: id(6),
    email: intent.target.email,
  },
  signedIn: HostedAuthState = {
    status: "authenticated",
    identity: { userId: id(8), sessionId: id(9), email: "member@example.test" },
  };
const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
function reply(url: string, body: unknown) {
  const result = authResponse(url, body);
  result.headers.set("cache-control", "no-store");
  return result;
}
function response(url: string, init: RequestInit) {
  const request = parseInstanceOwnerRecoveryRequest(
    JSON.parse(String(init.body)),
    browserConnection.projectReference,
  );
  return reply(
    url,
    request.command === "instance-owner-recovery.lookup"
      ? {
          command: request.command,
          projectReference: request.projectReference,
          requestId: request.requestId,
          email: request.email,
          instanceId: intent.instanceId,
          status: "found",
          target: { ...intent.target, email: request.email },
        }
      : {
          ...receipt,
          requestId: request.requestId,
          instanceId: request.instanceId,
          target: request.target,
        },
  );
}
function setup(initial: HostedAuthState = { status: "signed-out" }) {
  let state = initial;
  const storage = storageFixture(),
    listeners = new Set<() => void>(),
    auth = {
      getSnapshot: vi.fn(() => state),
      subscribe: vi.fn((listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
      credentials: vi.fn(),
    },
    fetch = vi.fn(async (url: string, init: RequestInit) =>
      response(url, init),
    ),
    input = {
      connection: { ...browserConnection },
      storage: storage.storage,
      auth,
      fetch,
    },
    controller = create(input);
  disposals.push(() => controller.dispose());
  return {
    ...storage,
    listeners,
    auth,
    fetch,
    input,
    controller,
    change(next: HostedAuthState) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}
async function issue(owner: ReturnType<ReturnType<typeof create>["current"]>) {
  await owner.ownerLookup.lookup(lookup);
  return owner.issue(intent.requestId, credential);
}

describe("current owner selection and connection lifetime", () => {
  it("opens lazily without an application actor and issues only from the current selected target", async () => {
    const f = setup(),
      owner = f.controller.current();
    expect(f.storage.getItem).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
    await expect(
      owner.issue(intent.requestId, credential),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(await issue(owner)).toEqual(receipt);
    expect(f.auth.credentials).not.toHaveBeenCalled();
    expect(owner.getSnapshot().entries[0]?.hasMaterial).toBe(true);
    const stored = JSON.stringify([...f.values.values()]);
    expect(stored).not.toContain(credential.managementToken);
    expect(stored).not.toContain('"token"');
    expect(stored).not.toContain('"actorId"');
    for (const [, init] of f.fetch.mock.calls) {
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBeNull();
      expect(headers.get("apikey")).toBe(browserConnection.publishableKey);
    }
  });
  it("new lookup clears old code material and permits issuance only after its current result", async () => {
    const f = setup(),
      owner = f.controller.current();
    await issue(owner);
    const gate = deferred<Response>();
    f.fetch.mockReturnValueOnce(gate.promise);
    const pending = owner.ownerLookup.lookup({ ...lookup, requestId: id(7) });
    expect(owner.getSnapshot().entries).toEqual([]);
    await expect(owner.issue(id(9), credential)).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(3));
    const call = f.fetch.mock.calls[2]!;
    gate.resolve(response(call[0], call[1]));
    await pending;
    expect(owner.recover().entries[0]?.hasMaterial).toBe(false);
    expect(await owner.issue(id(9), credential)).toMatchObject({
      requestId: id(9),
    });
  });
  it("retains connection history across sign-in, sign-out and account/session replacement while retiring views", async () => {
    const f = setup(),
      first = f.controller.current();
    await issue(first);
    f.change(signedIn);
    expect(first.getSnapshot()).toMatchObject({
      status: "closed",
      entries: [],
    });
    const signed = f.controller.current();
    expect(signed.recover().entries[0]).toMatchObject({
      receipt,
      hasMaterial: false,
    });
    f.change({ ...signedIn });
    expect(f.controller.current()).toBe(signed);
    f.change({
      status: "authenticated",
      identity: { userId: id(10), sessionId: id(11), email: null },
    });
    expect(signed.getSnapshot().status).toBe("closed");
    const other = f.controller.current();
    expect(other.recover().entries[0]?.receipt).toEqual(receipt);
    f.change({ status: "signed-out" });
    expect(other.getSnapshot().status).toBe("closed");
    expect(f.controller.current().recover().entries[0]?.receipt).toEqual(
      receipt,
    );
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });
  it.each(["checking", "error"])(
    "retires private views on Auth %s until stable identity inspection",
    (kind) => {
      const f = setup(),
        owner = f.controller.current();
      f.change(
        kind === "checking"
          ? { status: "checking" }
          : { status: "error", error: platformError("retry_later") },
      );
      expect(owner.getSnapshot().status).toBe("closed");
      expect(() => f.controller.current()).toThrow(
        expect.objectContaining({ code: "retry_later" }),
      );
      f.change({ status: "signed-out" });
      expect(f.controller.current()).not.toBe(owner);
      expect(f.fetch).not.toHaveBeenCalled();
    },
  );
  it("failed Auth inspection retires a held view and allows a later stable inspection", () => {
    const f = setup(),
      owner = f.controller.current();
    f.auth.getSnapshot.mockImplementationOnce(() => {
      throw new Error(credential.managementToken);
    });
    expect(() => f.controller.current()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(owner.getSnapshot().status).toBe("closed");
    expect(f.controller.current()).not.toBe(owner);
  });
  it("suppresses a lost late issuance after identity change and recovers only its exact original", async () => {
    const f = setup(),
      owner = f.controller.current();
    await owner.ownerLookup.lookup(lookup);
    const gate = deferred<Response>();
    f.fetch.mockReturnValueOnce(gate.promise);
    const pending = owner.issue(intent.requestId, credential),
      rejected = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(2));
    f.change(signedIn);
    await rejected;
    const sent = f.fetch.mock.calls[1]!;
    gate.resolve(response(sent[0], sent[1]));
    await gate.promise;
    expect(owner.getSnapshot().entries).toEqual([]);
    const next = f.controller.current();
    expect(next.recover().entries[0]?.receipt).toBeNull();
    expect(
      await next.checkOriginal(intent.instanceId, intent.requestId, {
        ...credential,
        managementToken: "replacement-proof",
      }),
    ).toEqual(receipt);
    expect(
      f.fetch.mock.calls.filter(
        ([, init]) =>
          JSON.parse(String(init.body)).command ===
          "instance-owner-recovery.issue",
      ),
    ).toHaveLength(1);
  });
  it("blocks reentry during identity retirement and follows a nested identity notification", () => {
    const f = setup(),
      owner = f.controller.current();
    let blocked: unknown;
    owner.subscribe(() => {
      try {
        f.controller.current();
      } catch (error) {
        blocked = error;
      }
      f.change({
        status: "authenticated",
        identity: { userId: id(13), sessionId: id(14), email: null },
      });
    });
    f.change(signedIn);
    expect(blocked).toMatchObject({ code: "cancelled" });
    expect(f.controller.current()).not.toBe(owner);
  });
  it("captures connection and fetch while disposal remains final", async () => {
    const f = setup(),
      owner = f.controller.current();
    f.input.connection.projectReference = "b".repeat(20);
    f.input.fetch = vi.fn();
    expect(await issue(owner)).toEqual(receipt);
    expect(f.input.fetch).not.toHaveBeenCalled();
    f.controller.dispose();
    f.controller.dispose();
    expect(f.listeners.size).toBe(0);
    expect(() => f.controller.current()).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    await expect(owner.ownerLookup.lookup(lookup)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(
      owner.issue(intent.requestId, credential),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      owner.checkOriginal(intent.instanceId, intent.requestId, credential),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      owner.repairReceipt(intent.instanceId, intent.requestId),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(() =>
      owner.issuedMaterial(
        intent.instanceId,
        intent.requestId,
        receipt.issuedAt,
      ),
    ).toThrow();
  });
  it("close clears selection and material but permits history-only reopening and storage repair", async () => {
    const f = setup(),
      owner = f.controller.current();
    await issue(owner);
    owner.close();
    owner.close();
    expect(owner.ownerLookup.getSnapshot().status).toBe("idle");
    expect(owner.recover().entries[0]).toMatchObject({
      receipt,
      hasMaterial: false,
    });
    f.storage.clear();
    owner.recover();
    const calls = f.fetch.mock.calls.length;
    expect(
      await owner.repairReceipt(intent.instanceId, intent.requestId),
    ).toEqual(receipt);
    expect(f.fetch).toHaveBeenCalledTimes(calls);
  });
  it("rejects malformed connections before Auth inspection", () => {
    const f = setup(),
      calls = f.auth.getSnapshot.mock.calls.length;
    expect(() =>
      create({
        ...f.input,
        connection: { ...browserConnection, projectReference: "bad" },
      }),
    ).toThrow();
    expect(f.auth.getSnapshot).toHaveBeenCalledTimes(calls);
  });
});

describe("browser session owner recovery access", () => {
  function browser(missingStorage = false) {
    const f = browserPersonalSharingFixture({ missingStorage });
    f.overrides.set("instance-owner-recovery", response);
    disposals.push(f.dispose);
    return f;
  }
  it("exposes signed-out recovery lazily and retires it through sign-in, bootstrap and sign-out", async () => {
    const f = browser();
    f.controller.select(browserConnection);
    await expect
      .poll(() => f.controller.getSnapshot().status)
      .toBe("signed-out");
    const first = f.controller.ownerRecovery();
    await issue(first);
    await f.signIn();
    expect(first.getSnapshot().status).toBe("closed");
    const signed = f.controller.ownerRecovery();
    await f.controller.refresh();
    expect(f.controller.ownerRecovery()).toBe(signed);
    await f.controller.signOut();
    expect(signed.getSnapshot().status).toBe("closed");
    await expect
      .poll(() => f.controller.getSnapshot().status)
      .toBe("signed-out");
    expect(f.controller.ownerRecovery().recover().entries[0]?.receipt).toEqual(
      receipt,
    );
    expect(
      f.fetch.mock.calls.filter(([url]) =>
        url.endsWith("/instance-owner-recovery"),
      ),
    ).toHaveLength(2);
  });
  it.each(["disconnect", "select", "dispose", "signOut"] as const)(
    "retires a dispatched owner issuance immediately on %s",
    async (kind) => {
      const f = browser();
      f.controller.select(browserConnection);
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
      const owner = f.controller.ownerRecovery();
      await owner.ownerLookup.lookup(lookup);
      const gate = deferred<Response>();
      f.overrides.set("instance-owner-recovery", () => gate.promise);
      const pending = owner.issue(intent.requestId, credential),
        rejected = expect(pending).rejects.toMatchObject({
          code: "transport_outcome_unknown",
        });
      await vi.waitFor(() =>
        expect(
          f.fetch.mock.calls.filter(([url]) =>
            url.endsWith("/instance-owner-recovery"),
          ),
        ).toHaveLength(2),
      );
      if (kind === "select")
        f.controller.select({ ...browserConnection, id: id(99) });
      else if (kind === "signOut") await f.controller.signOut();
      else f.controller[kind]();
      await rejected;
      const sent = f.fetch.mock.calls.find(
        ([url, init]) =>
          url.endsWith("/instance-owner-recovery") &&
          JSON.parse(String(init.body)).command ===
            "instance-owner-recovery.issue",
      )!;
      gate.resolve(response(sent[0], sent[1]));
      await gate.promise;
      expect(owner.getSnapshot()).toMatchObject({
        status: "closed",
        entries: [],
      });
      if (kind === "select") {
        await expect
          .poll(() => f.controller.getSnapshot().status)
          .toBe("signed-out");
        expect(f.controller.ownerRecovery().recover().entries).toEqual([]);
      }
    },
  );
  it("omits owner access without mutation storage while ordinary bootstrap remains usable", async () => {
    const f = browser(true);
    await f.start();
    expect(() => f.controller.ownerRecovery()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
  });
  it.each(["removed", "unavailable"] as const)(
    "retires owner views on cross-tab Auth storage %s",
    async (kind) => {
      const storage = memoryBrowserStorage(),
        mutations = storageFixture(),
        changes = new Set<(key: string | null) => void>(),
        fetch = vi.fn(async (url: string, init: RequestInit) =>
          response(url, init),
        );
      const controller = createBrowserSession({
        storage,
        mutationStorage: mutations.storage,
        fetch,
        storageChanges(listener) {
          changes.add(listener);
          return () => {
            changes.delete(listener);
          };
        },
      });
      disposals.push(() => controller.dispose());
      controller.select(browserConnection);
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      const owner = controller.ownerRecovery();
      await issue(owner);
      const read = vi.spyOn(storage, "getItem");
      if (kind === "unavailable")
        read.mockImplementation(() => {
          throw new Error(credential.managementToken);
        });
      for (const listener of changes)
        listener(`essential-budget:auth:${browserConnection.projectReference}`);
      expect(owner.getSnapshot()).toMatchObject({
        status: "closed",
        entries: [],
      });
      if (kind === "unavailable") {
        expect(controller.getSnapshot().status).toBe("auth-error");
        expect(() => controller.ownerRecovery()).toThrow(
          expect.objectContaining({ code: "retry_later" }),
        );
        read.mockRestore();
        await controller.retry();
      } else {
        expect(() => controller.ownerRecovery()).toThrow(
          expect.objectContaining({ code: "cancelled" }),
        );
        await controller.signOut();
      }
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      expect(controller.ownerRecovery().recover().entries[0]?.receipt).toEqual(
        receipt,
      );
      expect(fetch).toHaveBeenCalledTimes(2);
      controller.dispose();
      expect(changes.size).toBe(0);
    },
  );
});
