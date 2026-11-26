import { afterEach, describe, expect, it } from "vitest";
import { parseProvisioningOwnerHandoff } from "@essential-budget/core";
import { browserInstanceInvitationsFixture } from "./browser-instance-invitations-fixture.js";
import {
  authResponse,
  authSession,
  browserConnection,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";

const instanceId = "00000000-0000-4000-8000-000000000003",
  requestId = "00000000-0000-4000-8000-000000000030",
  otherId = "00000000-0000-4000-8000-000000000031",
  otherSession = "00000000-0000-4000-8000-000000000032",
  password = "synthetic-owner-password";
const handoff = () =>
  parseProvisioningOwnerHandoff({
    format: 1,
    state: "sign-in-required",
    connection: browserConnection,
    requestId,
    instanceId,
    userId: sessionUser,
    email: "owner@example.invalid",
    passwordOutcome: "accepted",
  });
const access = {
  connectionId: browserConnection.id,
  projectReference: browserConnection.projectReference,
  instanceId,
  userId: sessionUser,
  requestId,
};
const required = (user = sessionUser, instance = instanceId) => ({
  state: "membership-required",
  mode: "hosted",
  instanceId: instance,
  userId: user,
});

const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
function setup() {
  const f = browserInstanceInvitationsFixture();
  disposals.push(() => f.dispose());
  // Every network request in arrival order, so a read can be placed after a sign-in.
  const requests: string[] = [],
    tokenBodies: unknown[] = [];
  let reply: () => unknown = () => ({
    ...readyBootstrap(),
    instanceRole: "administrator",
  });
  f.overrides.set("fn_session_bootstrap", (url) => {
    requests.push("bootstrap");
    return authResponse(url, reply());
  });
  f.overrides.set("token", (url, init) => {
    requests.push("token");
    tokenBodies.push(JSON.parse(String(init.body)));
    return authResponse(url, authSession());
  });
  return {
    ...f,
    requests,
    tokenBodies,
    bootstraps: () => requests.filter((name) => name === "bootstrap").length,
    setBootstrap(value: () => unknown) {
      reply = value;
    },
    async select() {
      f.controller.select(browserConnection);
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
    },
    /** Holds the next bootstrap reply and reports when its request has arrived. */
    holdBootstrap() {
      const held = deferredAuth<unknown>();
      let arrived = false;
      f.overrides.set("fn_session_bootstrap", (url) => {
        requests.push("bootstrap");
        arrived = true;
        // Every held request gets its own response; a retired reader cannot consume another's.
        return held.promise.then((body) => authResponse(url, body));
      });
      return {
        arrived: () => expect.poll(() => arrived).toBe(true),
        release: (body: unknown = reply()) => held.resolve(body),
      };
    },
    /** Holds the next password sign-in reply. */
    holdToken(session: unknown = authSession()) {
      const held = deferredAuth<unknown>();
      let arrived = false;
      f.overrides.set("token", (url) => {
        requests.push("token");
        arrived = true;
        return held.promise.then((body) => authResponse(url, body));
      });
      return {
        arrived: () => expect.poll(() => arrived).toBe(true),
        release: () => held.resolve(session),
      };
    },
  };
}

describe("browser owner sign-in and fresh bootstrap for a provisioning handoff", () => {
  it("signs the expected owner in through the selected connection and reports verified access", async () => {
    const f = setup();
    await f.select();
    const result = await f.controller.signInProvisionedOwner(
      handoff(),
      password,
    );
    expect(result).toEqual(access);
    expect(Object.isFrozen(result)).toBe(true);
    expect(f.tokenBodies).toEqual([
      { email: "owner@example.invalid", password, gotrue_meta_security: {} },
    ]);
    // One sign-in, then only reads. The cases below prove which read is the verifying one.
    expect(f.requests[0]).toBe("token");
    expect(f.requests.slice(1).every((name) => name === "bootstrap")).toBe(
      true,
    );
    expect(f.bootstraps()).toBeGreaterThan(0);
    const state = f.controller.getSnapshot();
    expect(state).toMatchObject({
      status: "ready",
      connection: browserConnection,
      identity: { userId: sessionUser },
      bootstrap: { instanceId, instanceRole: "administrator" },
    });
    expect(f.controller.ready().instanceInvitations).toBeDefined();
    // The password reaches the sign-in request only: no browser store keeps it.
    const stored = [...f.storage.values.values()];
    for (let index = 0; index < f.mutationStorage.length; index++)
      stored.push(
        f.mutationStorage.getItem(f.mutationStorage.key(index) ?? "") ?? "",
      );
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.join("\n")).not.toContain(password);
  });

  it("verifies a new Auth session for the same owner over an already ready generation", async () => {
    const f = setup();
    await f.start();
    const first = f.controller.getSnapshot();
    if (first.status !== "ready") throw new Error("Ready session required");
    // A real password grant mints a new session; the fixture default repeats the old one.
    f.overrides.set("token", (url) =>
      authResponse(
        url,
        authSession(
          browserConnection.projectReference,
          sessionUser,
          otherSession,
        ),
      ),
    );
    const before = f.bootstraps();
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).resolves.toEqual(access);
    expect(f.bootstraps()).toBeGreaterThan(before);
    const next = f.controller.getSnapshot();
    if (next.status !== "ready") throw new Error("Ready session required");
    expect(next.context.generation).toBeGreaterThan(first.context.generation);
    expect(next.identity).toMatchObject({
      userId: sessionUser,
      sessionId: otherSession,
    });
  });

  it("does not accept an already ready generation when a repeated sign-in keeps the same session", async () => {
    const f = setup();
    await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({
      status: "ready",
      bootstrap: { instanceRole: "administrator" },
    });
    const before = f.bootstraps();
    // Administration is removed after the cached snapshot was read.
    f.setBootstrap(() => readyBootstrap());
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "denied", retryable: false });
    expect(f.bootstraps()).toBeGreaterThan(before);
    // Ordinary membership remains usable; only setup completion is refused.
    expect(f.controller.getSnapshot()).toMatchObject({
      status: "ready",
      bootstrap: { instanceRole: "member" },
    });
    expect(f.controller.ready().instanceInvitations).toBeUndefined();
  });

  it("replaces a ready generation with a new scope generation before reporting access", async () => {
    const f = setup();
    await f.start();
    const first = f.controller.getSnapshot();
    if (first.status !== "ready") throw new Error("Ready session required");
    const data = f.controller.ready().data;
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).resolves.toEqual(access);
    const next = f.controller.getSnapshot();
    if (next.status !== "ready") throw new Error("Ready session required");
    expect(next.context.generation).toBeGreaterThan(first.context.generation);
    expect(f.controller.ready().data).not.toBe(data);
  });

  it("keeps a wrong password retryable without bootstrap or completion", async () => {
    const f = setup();
    await f.select();
    f.overrides.set("token", (url) => {
      f.requests.push("token");
      return authResponse(
        url,
        { code: 400, error_code: "invalid_credentials", msg: "Synthetic" },
        400,
      );
    });
    const refused: unknown = await f.controller
      .signInProvisionedOwner(handoff(), "wrong-password")
      .catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "unauthenticated" });
    expect(JSON.stringify(refused)).not.toContain("wrong-password");
    expect(f.bootstraps()).toBe(0);
    expect(f.controller.getSnapshot().status).toBe("signed-out");
    f.overrides.set("token", (url) => authResponse(url, authSession()));
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).resolves.toEqual(access);
  });

  it("keeps a failed verifying read retryable", async () => {
    const f = setup();
    await f.select();
    f.setBootstrap(() => {
      throw new Error("Synthetic transport failure");
    });
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ retryable: true });
    expect(f.controller.getSnapshot().status).toBe("error");
    f.setBootstrap(() => ({
      ...readyBootstrap(),
      instanceRole: "administrator",
    }));
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).resolves.toEqual(access);
  });

  it.each([
    ["another connection", { id: otherId }],
    ["another project", { projectReference: "b".repeat(20) }],
    [
      "another public key",
      { publishableKey: "sb_publishable_" + "q".repeat(32) },
    ],
    ["another group name", { name: "Different group" }],
  ])("sends no password for a handoff issued to %s", async (_name, change) => {
    const f = setup();
    await f.select();
    await expect(
      f.controller.signInProvisionedOwner(
        { ...handoff(), connection: { ...browserConnection, ...change } },
        password,
      ),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    expect(f.requests).toEqual([]);
    expect(f.controller.getSnapshot().status).toBe("signed-out");
  });

  it.each([
    null,
    {},
    { ...handoff(), password },
    { ...handoff(), state: "ready" },
  ])(
    "refuses a malformed or secret-bearing handoff before sign-in",
    async (input) => {
      const f = setup();
      await f.select();
      await expect(
        f.controller.signInProvisionedOwner(input, password),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(f.requests).toEqual([]);
    },
  );

  it.each(["", null, "p".repeat(1025)])(
    "refuses an unusable password before any request",
    async (value) => {
      const f = setup();
      await f.select();
      await expect(
        f.controller.signInProvisionedOwner(handoff(), value),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(f.requests).toEqual([]);
    },
  );

  it.each([
    ["missing membership", () => required(), "denied", "required"],
    [
      "a member without administration",
      () => readyBootstrap(),
      "denied",
      "ready",
    ],
    [
      "a different instance",
      () => ({
        ...readyBootstrap(),
        instanceId: otherId,
        instanceRole: "administrator",
      }),
      "duplicate_request_mismatch",
      "ready",
    ],
    [
      "membership required in a different instance",
      () => required(sessionUser, otherId),
      "duplicate_request_mismatch",
      "required",
    ],
  ] as const)(
    "does not complete for %s while ordinary sign-in stays valid",
    async (_name, bootstrap, code, status) => {
      const f = setup();
      await f.select();
      f.setBootstrap(bootstrap);
      await expect(
        f.controller.signInProvisionedOwner(handoff(), password),
      ).rejects.toMatchObject({ code });
      expect(f.controller.getSnapshot().status).toBe(status);
    },
  );

  it("does not complete when the password signs in a different account", async () => {
    const f = setup();
    await f.select();
    f.overrides.set("token", (url) =>
      authResponse(
        url,
        authSession(browserConnection.projectReference, otherId, otherSession),
      ),
    );
    f.setBootstrap(() => ({
      ...readyBootstrap(),
      user: { id: otherId, email: null },
      instanceRole: "administrator",
    }));
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    expect(f.controller.getSnapshot()).toMatchObject({
      identity: { userId: otherId },
    });
  });

  it.each(["sign-in", "bootstrap"] as const)(
    "rejects the result when the selection changes during %s",
    async (phase) => {
      const f = setup();
      await f.select();
      const held = phase === "sign-in" ? f.holdToken() : f.holdBootstrap();
      const pending = f.controller.signInProvisionedOwner(handoff(), password),
        rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
      await held.arrived();
      const other = {
        ...browserConnection,
        id: otherId,
        projectReference: "b".repeat(20),
      };
      f.controller.select(other);
      held.release();
      await rejected;
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
      expect(f.controller.getSnapshot()).toMatchObject({ connection: other });
    },
  );

  it.each(["sign-in", "bootstrap"] as const)(
    "rejects the result when sign-out begins during %s",
    async (phase) => {
      const f = setup();
      await f.select();
      const held = phase === "sign-in" ? f.holdToken() : f.holdBootstrap();
      const pending = f.controller.signInProvisionedOwner(handoff(), password),
        rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
      await held.arrived();
      const signingOut = f.controller.signOut();
      await expect(
        f.controller.signInProvisionedOwner(handoff(), password),
      ).rejects.toMatchObject({ code: "cancelled" });
      held.release();
      await rejected;
      await signingOut;
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
      expect(
        f.storage.getItem(
          `essential-budget:auth:${browserConnection.projectReference}`,
        ),
      ).toBeNull();
    },
  );

  it.each(["disconnect", "dispose"] as const)(
    "suppresses a late result after %s cleanup",
    async (action) => {
      const f = setup();
      await f.select();
      const held = f.holdBootstrap();
      const pending = f.controller.signInProvisionedOwner(handoff(), password),
        rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
      await held.arrived();
      f.controller[action]();
      held.release();
      await rejected;
      expect(f.controller.getSnapshot().status).toBe("unselected");
      await expect(
        f.controller.signInProvisionedOwner(handoff(), password),
      ).rejects.toMatchObject({ code: "cancelled" });
    },
  );

  it("refuses a concurrent owner operation and still completes the first", async () => {
    const f = setup();
    await f.select();
    const held = f.holdToken();
    const first = f.controller.signInProvisionedOwner(handoff(), password);
    await held.arrived();
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "retry_later", retryable: true });
    // An ordinary sign-in cannot share the same Auth request either.
    await expect(
      f.controller.signIn({ email: "owner@example.invalid", password }),
    ).rejects.toMatchObject({ code: "retry_later" });
    held.release();
    await expect(first).resolves.toEqual(access);
    expect(f.requests.filter((name) => name === "token")).toHaveLength(1);
  });

  it("refuses a second owner operation while the first one's read is pending", async () => {
    const f = setup();
    await f.select();
    const held = f.holdBootstrap();
    const first = f.controller.signInProvisionedOwner(handoff(), password);
    await held.arrived();
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "retry_later", retryable: true });
    expect(f.requests.filter((name) => name === "token")).toHaveLength(1);
    held.release();
    await expect(first).resolves.toEqual(access);
  });

  it("does not complete when the server reports a user other than the signed-in account", async () => {
    const f = setup();
    await f.select();
    f.overrides.set("token", (url) =>
      authResponse(
        url,
        authSession(browserConnection.projectReference, otherId, otherSession),
      ),
    );
    // The reply names the expected owner, but the Auth session belongs to someone else.
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "unauthenticated", retryable: false });
    expect(f.controller.getSnapshot().status).not.toBe("ready");
  });

  it("rejects the result when a listener replaces the selection as the new generation starts", async () => {
    const f = setup();
    await f.select();
    const other = {
      ...browserConnection,
      id: otherId,
      projectReference: "b".repeat(20),
    };
    // Each generation first publishes its unread state; the second one is the owner's.
    let generations = 0;
    f.controller.subscribe(() => {
      const state = f.controller.getSnapshot();
      if (state.status === "unknown" && ++generations === 2)
        f.controller.select(other);
    });
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(generations).toBe(2);
    expect(f.controller.getSnapshot()).toMatchObject({ connection: other });
  });

  it("rejects the result when another sign-in replaces the session during bootstrap", async () => {
    const f = setup();
    await f.select();
    const held = f.holdBootstrap();
    const pending = f.controller.signInProvisionedOwner(handoff(), password),
      rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await held.arrived();
    f.overrides.set("token", (url) =>
      authResponse(
        url,
        authSession(browserConnection.projectReference, otherId, otherSession),
      ),
    );
    f.overrides.set("fn_session_bootstrap", (url) =>
      authResponse(url, required(otherId)),
    );
    await f.controller.signIn({ email: "member@example.invalid", password });
    held.release();
    await rejected;
    await expect.poll(() => f.controller.getSnapshot().status).toBe("required");
    expect(f.controller.getSnapshot()).toMatchObject({
      identity: { userId: otherId },
    });
  });

  it("reports cancellation for an aborted caller without claiming completion", async () => {
    const f = setup();
    await f.select();
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password, {
        signal: aborted.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.requests).toEqual([]);
    const held = f.holdBootstrap(),
      caller = new AbortController();
    const pending = f.controller.signInProvisionedOwner(handoff(), password, {
        signal: caller.signal,
      }),
      rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await held.arrived();
    caller.abort();
    await rejected;
    held.release();
    // The ordinary session it started is real and stays available.
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
  });

  it("rejects the result when the same connection is selected again during bootstrap", async () => {
    const f = setup();
    await f.select();
    const held = f.holdBootstrap();
    const pending = f.controller.signInProvisionedOwner(handoff(), password),
      rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await held.arrived();
    // The same project is a new selection with its own Auth client and owner.
    f.controller.select(browserConnection);
    held.release();
    await rejected;
    // The stored ordinary session is restored by the new selection; no access was reported.
    await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
  });

  it("rejects the result when a listener replaces the selection as the verified state publishes", async () => {
    const f = setup();
    await f.select();
    const other = {
      ...browserConnection,
      id: otherId,
      projectReference: "b".repeat(20),
    };
    let replaced = 0;
    f.controller.subscribe(() => {
      if (f.controller.getSnapshot().status === "ready" && ++replaced === 1)
        f.controller.select(other);
    });
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(replaced).toBe(1);
    expect(f.controller.getSnapshot()).toMatchObject({ connection: other });
  });

  it("completes from its own generation when the same session signs in again during the read", async () => {
    const f = setup();
    await f.select();
    const held = f.holdBootstrap();
    const pending = f.controller.signInProvisionedOwner(handoff(), password);
    await held.arrived();
    const generation = f.bootstraps();
    // A repeated SIGNED_IN for the same session and user keeps the generation being read.
    await f.controller.signIn({ email: "owner@example.invalid", password });
    expect(f.bootstraps()).toBe(generation);
    held.release();
    await expect(pending).resolves.toEqual(access);
    expect(f.bootstraps()).toBe(generation);
    expect(f.controller.getSnapshot().status).toBe("ready");
  });

  it("shares an explicit retry with the verifying read without another generation", async () => {
    const f = setup();
    await f.select();
    const held = f.holdBootstrap();
    const pending = f.controller.signInProvisionedOwner(handoff(), password);
    await held.arrived();
    const reads = f.bootstraps(),
      retried = f.controller.retry();
    held.release();
    await expect(pending).resolves.toEqual(access);
    await retried;
    expect(f.bootstraps()).toBe(reads);
  });

  it("requires a selected connection", async () => {
    const f = setup();
    await expect(
      f.controller.signInProvisionedOwner(handoff(), password),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.requests).toEqual([]);
  });
});
