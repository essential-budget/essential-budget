import { afterEach, describe, expect, it, vi } from "vitest";
import { instanceAdmissionIntent } from "@essential-budget/core";
import { createBrowserInstanceAdmissionJournal } from "../src/instance-admission-journal.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import {
  authResponse,
  authSession,
  browserConnection,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";
import {
  create,
  existing,
  receipt,
  reply,
  requestId,
  other,
} from "./instance-admission-browser-fixture.js";

const disposals: (() => void)[] = [];
function setup(options: { missingStorage?: boolean } = {}) {
  const f = browserPersonalSharingFixture(options);
  disposals.push(() => f.dispose());
  const admitted = {
    ...receipt,
    actorId: sessionUser,
    instanceId: "00000000-0000-4000-8000-000000000003",
  };
  const journal = (actor: string | null = null) =>
    createBrowserInstanceAdmissionJournal(
      f.mutationStorage,
      browserConnection,
      actor,
    );
  let membership = true;
  const admission = vi.fn((url: string) => {
    membership = true;
    return reply(admitted, 200, url);
  });
  f.overrides.set("instance-admission", admission);
  const bootstrap = vi.fn((url: string) =>
    authResponse(
      url,
      membership
        ? readyBootstrap()
        : {
            state: "membership-required",
            mode: "hosted",
            instanceId: admitted.instanceId,
            userId: sessionUser,
          },
    ),
  );
  f.overrides.set("fn_session_bootstrap", bootstrap);
  return {
    ...f,
    admitted,
    journal,
    admission,
    bootstrap,
    setMembership(value: boolean) {
      membership = value;
    },
    async select() {
      f.controller.select(browserConnection);
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
    },
    seed(actor: string | null = null, accepted = true) {
      const original = instanceAdmissionIntent(
        actor === null ? create : existing,
        browserConnection,
        instanceInvitationTokenDigest(create.token),
        actor,
      );
      journal(actor).put(original);
      if (accepted) journal(actor).accept(original, admitted);
    },
  };
}
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
describe("browser session admission and fresh bootstrap handoff", () => {
  it("accepts new-account creation before membership and clears recovery after sign-in bootstrap", async () => {
    const f = setup();
    await f.select();
    const owner = f.controller.admission();
    await owner.join(create);
    expect(f.journal().read()).toHaveLength(1);
    await f.signIn();
    expect(f.journal().read()).toEqual([]);
    expect(f.bootstrap).toHaveBeenCalledOnce();
    expect(f.admission).toHaveBeenCalledOnce();
    expect(owner.getSnapshot().pending).toEqual([]);
  });
  it("reconnects membership-required only with a saved accepted request and a fresh read", async () => {
    const f = setup();
    f.setMembership(false);
    await f.select();
    await f.controller.signIn({
      email: "member@example.invalid",
      password: "synthetic-password",
    });
    await expect.poll(() => f.controller.getSnapshot().status).toBe("required");
    const owner = f.controller.admission();
    await owner.join(existing);
    expect(f.journal(sessionUser).read()).toHaveLength(1);
    expect(f.bootstrap).toHaveBeenCalledOnce();
    f.controller.reconnectAfterAdmission(requestId);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(f.bootstrap).toHaveBeenCalledTimes(2);
    expect(f.journal(sessionUser).read()).toEqual([]);
    expect(f.admission).toHaveBeenCalledOnce();
  });
  it("does not clear a historical receipt when current membership has been removed", async () => {
    const f = setup();
    await f.start();
    f.seed(sessionUser);
    f.setMembership(false);
    f.controller.reconnectAfterAdmission(requestId);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("required");
    expect(f.journal(sessionUser).read()).toHaveLength(1);
    expect(() => f.controller.ready()).toThrow();
    expect(f.admission).not.toHaveBeenCalled();
  });
  it("does not clear a receipt saved after an already pending bootstrap began", async () => {
    const f = setup();
    await f.select();
    const pending = deferredAuth<Response>();
    let url = "";
    f.overrides.set("fn_session_bootstrap", (value) => {
      url = value;
      return pending.promise;
    });
    await f.controller.signIn({
      email: "member@example.invalid",
      password: "synthetic-password",
    });
    await expect.poll(() => url.length).toBeGreaterThan(0);
    await f.controller.admission().join(existing);
    pending.resolve(authResponse(url, readyBootstrap()));
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(f.journal(sessionUser).read()).toHaveLength(1);
    f.overrides.set("fn_session_bootstrap", f.bootstrap);
    f.controller.reconnectAfterAdmission(requestId);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(f.journal(sessionUser).read()).toEqual([]);
  });
  it("retains unknown originals through ordinary sign-in without replay", async () => {
    const f = setup();
    f.seed(null, false);
    await f.start();
    expect(f.journal().read()).toHaveLength(1);
    expect(f.admission).not.toHaveBeenCalled();
    expect(() => f.controller.reconnectAfterAdmission(requestId)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });
  it("keeps valid ready access when receipt cleanup fails", async () => {
    const f = setup();
    f.seed();
    const remove = f.mutationStorage.removeItem.bind(f.mutationStorage);
    vi.spyOn(f.mutationStorage, "removeItem").mockImplementation((key) => {
      if (key.includes(":instance-admission:"))
        throw new Error("Synthetic cleanup failure");
      remove(key);
    });
    await f.start();
    expect(f.controller.ready().data).toBeDefined();
    expect(f.controller.admissionRecoveryError()).toBe(true);
    expect(f.journal().read()).toHaveLength(1);
  });
  it("retires pending joins immediately while sign-out is still waiting", async () => {
    const f = setup();
    await f.start();
    const admitted = deferredAuth<Response>(),
      logout = deferredAuth<Response>();
    let joinUrl = "",
      logoutUrl = "";
    f.overrides.set("instance-admission", (url) => {
      joinUrl = url;
      return admitted.promise;
    });
    f.fetch.mockImplementation(async (url, init) => {
      if (url.includes("/logout?")) {
        logoutUrl = url;
        return logout.promise;
      }
      const name = new URL(url).pathname.split("/").at(-1) ?? "";
      return f.overrides.get(name)?.(url, init) ?? f.execute(url, init);
    });
    const owner = f.controller.admission(),
      joined = owner.join(existing);
    await expect.poll(() => joinUrl.length).toBeGreaterThan(0);
    const rejected = expect(joined).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const signingOut = f.controller.signOut();
    expect(() => f.controller.admission()).toThrow();
    admitted.resolve(reply(f.admitted, 200, joinUrl));
    await rejected;
    expect(owner.getSnapshot().pending).toEqual([]);
    await expect.poll(() => logoutUrl.length).toBeGreaterThan(0);
    logout.resolve(authResponse(logoutUrl, null, 204));
    await signingOut;
    expect(f.journal(sessionUser).read()[0]).toMatchObject({ receipt: null });
  });
  it.each(["disconnect", "replace", "dispose"])(
    "retires old admission owner on %s",
    async (action) => {
      const f = setup();
      await f.select();
      const owner = f.controller.admission();
      if (action === "disconnect") f.controller.disconnect();
      else if (action === "dispose") f.controller.dispose();
      else
        f.controller.select({
          ...browserConnection,
          id: other,
          projectReference: "b".repeat(20),
        });
      await expect(owner.join(create)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.admission).not.toHaveBeenCalled();
    },
  );
  it("recovers a saved creation receipt after reload without another admission request", async () => {
    const f = setup();
    f.seed();
    f.storage.setItem(
      `essential-budget:auth:${browserConnection.projectReference}`,
      JSON.stringify(authSession()),
    );
    f.controller.select(browserConnection);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(f.journal().read()).toEqual([]);
    expect(f.admission).not.toHaveBeenCalled();
  });
  it("suppresses old bootstrap setup when receipt capture replaces the selection", async () => {
    const f = setup();
    f.seed();
    f.storage.setItem(
      `essential-budget:auth:${browserConnection.projectReference}`,
      JSON.stringify(authSession()),
    );
    const get = f.mutationStorage.getItem.bind(f.mutationStorage);
    let replaced = false;
    vi.spyOn(f.mutationStorage, "getItem").mockImplementation((key) => {
      if (!replaced && key.includes(":instance-admission:")) {
        replaced = true;
        f.controller.select({ ...browserConnection, id: other });
      }
      return get(key);
    });
    f.controller.select(browserConnection);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(f.controller.getSnapshot()).toMatchObject({
      connection: { id: other },
      context: { connectionId: other },
    });
    expect(f.bootstrap).toHaveBeenCalledOnce();
    expect(f.journal().read()).toHaveLength(1);
  });
  it("suppresses old ready publication when receipt cleanup replaces the selection", async () => {
    const f = setup();
    f.seed();
    f.storage.setItem(
      `essential-budget:auth:${browserConnection.projectReference}`,
      JSON.stringify(authSession()),
    );
    const remove = f.mutationStorage.removeItem.bind(f.mutationStorage);
    let replaced = false;
    vi.spyOn(f.mutationStorage, "removeItem").mockImplementation((key) => {
      if (!replaced && key.includes(":instance-admission:")) {
        replaced = true;
        f.controller.select({ ...browserConnection, id: other });
      }
      remove(key);
    });
    const observed: string[] = [];
    f.controller.subscribe(() => {
      const state = f.controller.getSnapshot();
      if (state.status === "ready") observed.push(state.context.connectionId);
    });
    f.controller.select(browserConnection);
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
    expect(observed.length).toBeGreaterThan(0);
    expect(observed.every((id) => id === other)).toBe(true);
    expect(f.journal().read()).toEqual([]);
  });
  it("leaves ordinary access available without durable admission storage", async () => {
    const f = setup({ missingStorage: true });
    await f.start();
    expect(f.controller.ready().data).toBeDefined();
    expect(() => f.controller.admission()).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(() => f.controller.reconnectAfterAdmission(requestId)).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
  });
});
