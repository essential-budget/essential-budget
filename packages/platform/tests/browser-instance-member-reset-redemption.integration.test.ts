import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  parseInstanceMemberResetRedeem,
  parseInstanceMemberResetRecovery,
} from "@essential-budget/core/instance-member-reset";
import { createBrowserInstanceMemberResetRedemption as create } from "../src/browser-instance-member-reset-redemption.js";
import { createBrowserSession } from "../src/browser-session.js";
import { createBrowserInstanceMemberResetJournal } from "../src/instance-member-reset-journal.js";
import type { HostedAuthState } from "../src/hosted-auth.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import {
  browserConnection,
  authResponse,
  deferredAuth,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import {
  resetRecoveryId as id,
  resetCommitted as committed,
} from "./instance-member-reset-recovery-fixture.js";

const request = {
  command: "instance-member-reset.redeem",
  requestId: committed.requestId,
  resetId: committed.resetId,
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const signedIn: HostedAuthState = {
  status: "authenticated",
  identity: { userId: id(8), sessionId: id(9), email: "member@example.test" },
};
const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
function reply(url: string, body: unknown = committed) {
  const result = authResponse(url, body);
  result.headers.set("cache-control", "no-store");
  return result;
}
function setup(initial: HostedAuthState = { status: "signed-out" }) {
  let state = initial;
  const storage = storageFixture(),
    listeners = new Set<() => void>();
  const auth = {
    getSnapshot: vi.fn(() => state),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    credentials: vi.fn(),
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const raw: unknown = JSON.parse(String(init.body));
    try {
      parseInstanceMemberResetRedeem(raw);
    } catch {
      parseInstanceMemberResetRecovery(raw);
    }
    return reply(url);
  });
  const input = {
    connection: { ...browserConnection },
    auth,
    storage: storage.storage,
    fetch,
  };
  const controller = create(input);
  disposals.push(() => controller.dispose());
  return {
    ...storage,
    input,
    auth,
    fetch,
    controller,
    listeners,
    journal(userId: string | null = null) {
      return createBrowserInstanceMemberResetJournal(storage.storage, {
        projectReference: browserConnection.projectReference,
        connectionId: browserConnection.id,
        userId,
      });
    },
    change(next: HostedAuthState) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}
describe("selected-connection reset redemption composition", () => {
  it("constructs lazily and permits signed-out redemption without Auth credentials", async () => {
    const f = setup(),
      owner = f.controller.current();
    expect(f.storage.getItem).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(await owner.redeem(request)).toEqual(committed);
    expect(f.auth.credentials).not.toHaveBeenCalled();
    expect(f.journal().read()[0]?.scope.userId).toBeNull();
    const headers = new Headers(f.fetch.mock.calls[0]![1].headers);
    expect(headers.get("Authorization")).toBeNull();
    expect(headers.get("apikey")).toBe(browserConnection.publishableKey);
    expect(JSON.stringify([...f.values.values()])).not.toContain(request.token);
    expect(JSON.stringify([...f.values.values()])).not.toContain(
      request.password,
    );
  });
  it("keeps null and account journals separate across sign-in and sign-out", async () => {
    const f = setup(),
      original = f.controller.current();
    await original.redeem(request);
    f.change(signedIn);
    expect(original.getSnapshot()).toMatchObject({
      status: "closed",
      entries: [],
    });
    const authenticated = f.controller.current();
    expect(authenticated.recover().entries).toEqual([]);
    await authenticated.redeem(request);
    expect(f.journal(id(8)).read()).toHaveLength(1);
    f.change({ status: "signed-out" });
    expect(authenticated.getSnapshot().status).toBe("closed");
    const restored = f.controller.current();
    expect(restored.recover().entries[0]?.outcome).toEqual(committed);
    expect(await restored.redeem(request)).toEqual(committed);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.auth.credentials).not.toHaveBeenCalled();
  });
  it("keeps a stable owner through refresh and replaces it on user or session change", async () => {
    const f = setup(signedIn),
      owner = f.controller.current();
    await owner.redeem(request);
    f.change({ ...signedIn });
    expect(f.controller.current()).toBe(owner);
    f.change({
      status: "authenticated",
      identity: { userId: id(8), sessionId: id(10), email: null },
    });
    const replaced = f.controller.current();
    expect(replaced).not.toBe(owner);
    expect(owner.getSnapshot().status).toBe("closed");
    expect(replaced.recover().entries[0]?.outcome).toEqual(committed);
    f.change({
      status: "authenticated",
      identity: { userId: id(11), sessionId: id(12), email: null },
    });
    expect(replaced.getSnapshot().status).toBe("closed");
    expect(f.controller.current().recover().entries).toEqual([]);
    expect(f.fetch).toHaveBeenCalledOnce();
  });
  it.each(["checking", "error"])(
    "retires the old owner during Auth %s and requires a stable identity",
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
  it("treats unavailable Auth state as retryable and retires held ownership", () => {
    const f = setup(),
      owner = f.controller.current();
    f.auth.getSnapshot.mockImplementationOnce(() => {
      throw new Error(request.password);
    });
    expect(() => f.controller.current()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(owner.getSnapshot().status).toBe("closed");
    expect(f.controller.current()).not.toBe(owner);
  });
  it("suppresses a lost late write after account change and recovers only its original", async () => {
    const f = setup(),
      owner = f.controller.current(),
      gate = deferredAuth<Response>();
    f.fetch.mockReturnValueOnce(gate.promise);
    const pending = owner.redeem(request);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    f.change(signedIn);
    await expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    gate.resolve(reply(f.fetch.mock.calls[0]![0]));
    await gate.promise;
    expect(owner.getSnapshot().entries).toEqual([]);
    expect(f.journal().read()[0]?.outcome).toBeNull();
    f.change({ status: "signed-out" });
    const recovered = f.controller.current();
    await expect(recovered.redeem(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(
      await recovered.checkOriginal(request.requestId, request.token),
    ).toEqual(committed);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(f.fetch.mock.calls[1]![1].body))).toEqual({
      command: "instance-member-reset.recover",
      requestId: request.requestId,
      resetId: request.resetId,
      token: request.token,
    });
  });
  it("blocks reentry while retiring and follows a second synchronous Auth transition", () => {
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
    const next = f.controller.current();
    expect(next).not.toBe(owner);
    expect(next.getSnapshot().status).toBe("ready");
  });
  it("captures connection and ports and makes disposal final even through reentry", async () => {
    const f = setup(),
      owner = f.controller.current();
    f.input.connection.projectReference = "b".repeat(20);
    f.input.fetch = vi.fn();
    f.input.auth.getSnapshot = vi.fn(() => ({ status: "checking" }));
    expect(await owner.redeem(request)).toEqual(committed);
    expect(f.fetch.mock.calls[0]![0]).toContain(
      browserConnection.projectReference,
    );
    let blocked: unknown;
    owner.subscribe(() => {
      try {
        f.controller.current();
      } catch (error) {
        blocked = error;
      }
    });
    f.controller.dispose();
    f.controller.dispose();
    expect(blocked).toMatchObject({ code: "cancelled" });
    expect(f.listeners.size).toBe(0);
    expect(() => f.controller.current()).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    expect(f.journal().read()).toHaveLength(1);
  });
  it("refuses malformed connection before Auth access and blocks unavailable storage before fetch", async () => {
    const f = setup();
    const calls = f.auth.getSnapshot.mock.calls.length;
    expect(() =>
      create({
        ...f.input,
        connection: { ...browserConnection, projectReference: "bad" },
      }),
    ).toThrow();
    expect(f.auth.getSnapshot).toHaveBeenCalledTimes(calls);
    f.storage.setItem = vi.fn(() => {
      throw new Error(request.password);
    });
    const owner = f.controller.current();
    await expect(owner.redeem(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe("browser session reset access", () => {
  function browser(missingStorage = false) {
    const f = browserPersonalSharingFixture({ missingStorage });
    f.overrides.set("instance-member-reset", (url) => reply(url));
    disposals.push(f.dispose);
    return f;
  }
  it("exposes signed-out reset lazily and replaces it through sign-in, bootstrap and sign-out", async () => {
    const f = browser();
    f.controller.select(browserConnection);
    await expect
      .poll(() => f.controller.getSnapshot().status)
      .toBe("signed-out");
    const original = f.controller.memberReset();
    await original.redeem(request);
    await f.signIn();
    expect(original.getSnapshot().status).toBe("closed");
    const signed = f.controller.memberReset();
    await f.controller.refresh();
    expect(f.controller.memberReset()).toBe(signed);
    await f.controller.signOut();
    expect(signed.getSnapshot().status).toBe("closed");
    await expect
      .poll(() => f.controller.getSnapshot().status)
      .toBe("signed-out");
    expect(f.controller.memberReset().recover().entries[0]?.outcome).toEqual(
      committed,
    );
    expect(
      f.fetch.mock.calls.filter(([url]) =>
        url.endsWith("/instance-member-reset"),
      ),
    ).toHaveLength(1);
  });
  it.each(["disconnect", "select", "dispose", "signOut"])(
    "retires a dispatched reset immediately on %s",
    async (kind) => {
      const f = browser();
      f.controller.select(browserConnection);
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
      const owner = f.controller.memberReset(),
        gate = deferredAuth<Response>();
      f.overrides.set("instance-member-reset", () => gate.promise);
      const pending = owner.redeem(request);
      await vi.waitFor(() =>
        expect(
          f.fetch.mock.calls.some(([url]) =>
            url.endsWith("/instance-member-reset"),
          ),
        ).toBe(true),
      );
      if (kind === "disconnect") f.controller.disconnect();
      else if (kind === "select")
        f.controller.select({ ...browserConnection, id: id(99) });
      else if (kind === "dispose") f.controller.dispose();
      else await f.controller.signOut();
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      gate.resolve(
        reply(
          `https://${browserConnection.projectReference}.supabase.co/functions/v1/instance-member-reset`,
        ),
      );
      await gate.promise;
      expect(owner.getSnapshot()).toMatchObject({
        status: "closed",
        entries: [],
      });
      if (kind === "select") {
        await expect
          .poll(() => f.controller.getSnapshot().status)
          .toBe("signed-out");
        expect(f.controller.memberReset().recover().entries).toEqual([]);
      }
    },
  );
  it("omits reset access without persistent mutation storage while ordinary bootstrap works", async () => {
    const f = browser(true);
    await f.start();
    expect(() => f.controller.memberReset()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
  });
  it.each(["removed", "unavailable"])(
    "retires reset ownership on a cross-tab Auth storage %s notification",
    async (kind) => {
      const storage = memoryBrowserStorage(),
        mutations = storageFixture(),
        changes = new Set<(key: string | null) => void>(),
        fetch = vi.fn(async (url: string) => reply(url));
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
      const owner = controller.memberReset();
      await owner.redeem(request);
      const read = vi.spyOn(storage, "getItem");
      if (kind === "unavailable")
        read.mockImplementation(() => {
          throw new Error(request.password);
        });
      for (const listener of changes)
        listener(`essential-budget:auth:${browserConnection.projectReference}`);
      expect(owner.getSnapshot()).toMatchObject({
        status: "closed",
        entries: [],
      });
      if (kind === "unavailable") {
        expect(controller.getSnapshot().status).toBe("auth-error");
        expect(() => controller.memberReset()).toThrow(
          expect.objectContaining({ code: "retry_later" }),
        );
        read.mockRestore();
        await controller.retry();
      } else {
        expect(() => controller.memberReset()).toThrow(
          expect.objectContaining({ code: "cancelled" }),
        );
        await controller.signOut();
      }
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      expect(controller.memberReset().recover().entries[0]?.outcome).toEqual(
        committed,
      );
      expect(fetch).toHaveBeenCalledOnce();
      controller.dispose();
      expect(changes.size).toBe(0);
    },
  );
});
