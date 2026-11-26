import { describe, expect, it, vi } from "vitest";
import {
  bootstrapSchema,
  DomainError,
  parseProvisioningOwnerHandoff,
  type Bootstrap,
} from "@essential-budget/core";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { createBrowserProvisioningOwnerAccess } from "../src/browser-provisioning-owner-access.js";
import { browserConnection, deferredAuth } from "./browser-auth-fixture.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";

const instanceId = "00000000-0000-4000-8000-000000000003",
  requestId = "00000000-0000-4000-8000-000000000030",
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
    passwordOutcome: "unchanged",
  });
const administrator = (change: object = {}): Bootstrap =>
  bootstrapSchema.parse({
    ...readyBootstrap(),
    instanceRole: "administrator",
    ...change,
  });
const access = {
  connectionId: browserConnection.id,
  projectReference: browserConnection.projectReference,
  instanceId,
  userId: sessionUser,
  requestId,
};
/**
 * A deliberately permissive session: it never reports cancellation or staleness on
 * its own, so every refusal below is the owner's.
 */
function setup() {
  const order: string[] = [];
  let signedIn = deferredAuth<void>(),
    read = deferredAuth<Readonly<Bootstrap>>();
  const signIn = vi.fn<(input: unknown) => Promise<void>>(() => {
      order.push("sign-in");
      return signedIn.promise;
    }),
    ensure = vi.fn<
      (options?: { signal?: AbortSignal }) => Promise<Readonly<Bootstrap>>
    >(() => {
      order.push("read");
      return read.promise;
    }),
    renew = vi.fn(() => {
      order.push("renew");
      return { ensure };
    });
  const owner = createBrowserProvisioningOwnerAccess({
    connection: browserConnection,
    auth: { signIn },
    renew,
  });
  return {
    owner,
    order,
    signIn,
    renew,
    ensure,
    signedIn: () => signedIn,
    read: () => read,
    reset() {
      signedIn = deferredAuth<void>();
      read = deferredAuth<Readonly<Bootstrap>>();
    },
    async complete(value: Readonly<Bootstrap> = administrator()) {
      signedIn.resolve();
      read.resolve(value);
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("provisioning owner access operation", () => {
  it("signs in with the handoff email, then starts and verifies a new generation", async () => {
    const f = setup(),
      pending = f.owner.signIn(handoff(), password);
    await settle();
    expect(f.order).toEqual(["sign-in"]);
    expect(f.signIn).toHaveBeenCalledWith({
      email: "owner@example.invalid",
      password,
    });
    f.signedIn().resolve();
    await settle();
    expect(f.order).toEqual(["sign-in", "renew", "read"]);
    f.read().resolve(administrator());
    const result = await pending;
    expect(result).toEqual(access);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("forwards the caller signal to the generation read", async () => {
    const f = setup(),
      caller = new AbortController();
    void f.complete();
    await f.owner.signIn(handoff(), password, { signal: caller.signal });
    expect(f.ensure).toHaveBeenCalledWith({ signal: caller.signal });
  });

  it.each(["sign-in", "read"] as const)(
    "permits one operation at a time and releases after %s settles",
    async (phase) => {
      const f = setup(),
        first = f.owner.signIn(handoff(), password);
      if (phase === "read") f.signedIn().resolve();
      await settle();
      await expect(f.owner.signIn(handoff(), password)).rejects.toMatchObject({
        code: "retry_later",
        retryable: true,
      });
      expect(f.signIn).toHaveBeenCalledOnce();
      await f.complete();
      await expect(first).resolves.toEqual(access);
      f.reset();
      void f.complete();
      await expect(f.owner.signIn(handoff(), password)).resolves.toEqual(
        access,
      );
      expect(f.signIn).toHaveBeenCalledTimes(2);
    },
  );

  it("releases after a refusal so the same handoff can be retried", async () => {
    const f = setup();
    f.signedIn().reject(platformError("unauthenticated"));
    await expect(f.owner.signIn(handoff(), password)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(f.renew).not.toHaveBeenCalled();
    f.reset();
    void f.complete();
    await expect(f.owner.signIn(handoff(), password)).resolves.toEqual(access);
  });

  it("starts no generation when the caller cancels during sign-in", async () => {
    const f = setup(),
      caller = new AbortController(),
      pending = f.owner.signIn(handoff(), password, { signal: caller.signal });
    await settle();
    caller.abort();
    f.signedIn().resolve();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(f.renew).not.toHaveBeenCalled();
  });

  it("reports cancellation, not access, when the caller cancels during the read", async () => {
    const f = setup(),
      caller = new AbortController(),
      pending = f.owner.signIn(handoff(), password, { signal: caller.signal });
    f.signedIn().resolve();
    await settle();
    caller.abort();
    // The permissive session still answers with current administrator access.
    f.read().resolve(administrator());
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  });

  it("reports cancellation instead of a late failure after the caller cancels", async () => {
    const f = setup(),
      caller = new AbortController(),
      pending = f.owner.signIn(handoff(), password, { signal: caller.signal });
    await settle();
    caller.abort();
    f.signedIn().reject(platformError("unauthenticated"));
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  });

  it("uses neither sign-in nor a generation for an already cancelled caller", async () => {
    const f = setup(),
      caller = new AbortController();
    caller.abort();
    await expect(
      f.owner.signIn(handoff(), password, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.order).toEqual([]);
  });

  it.each([
    ["a different connection", { id: "00000000-0000-4000-8000-000000000031" }],
    ["a different project", { projectReference: "b".repeat(20) }],
  ])("uses no password for %s", async (_name, change) => {
    const f = setup();
    await expect(
      f.owner.signIn(
        { ...handoff(), connection: { ...browserConnection, ...change } },
        password,
      ),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    expect(f.order).toEqual([]);
  });

  it("refuses a malformed handoff with a stable code before sign-in", async () => {
    const f = setup();
    await expect(f.owner.signIn({}, password)).rejects.toEqual(
      platformError("invalid_input"),
    );
    expect(f.order).toEqual([]);
  });

  it.each([
    [
      "a platform refusal",
      platformError("capability_unavailable"),
      "capability_unavailable",
    ],
    ["a domain refusal", new DomainError("denied"), "denied"],
    ["an unknown failure", new Error("Synthetic"), "retry_later"],
  ] as const)(
    "reports %s from sign-in with a stable code",
    async (_n, thrown, code) => {
      const f = setup();
      f.signedIn().reject(thrown);
      await expect(f.owner.signIn(handoff(), password)).rejects.toEqual(
        platformError(code),
      );
      expect(f.renew).not.toHaveBeenCalled();
    },
  );

  it("reports a session that cannot start a generation without reading", async () => {
    const f = setup();
    f.renew.mockImplementation(() => {
      throw platformError("cancelled");
    });
    f.signedIn().resolve();
    await expect(f.owner.signIn(handoff(), password)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.ensure).not.toHaveBeenCalled();
  });

  it.each([
    ["a retired generation", platformError("cancelled"), "cancelled"],
    ["a failed read", platformError("retry_later"), "retry_later"],
    ["an unknown read failure", new Error("Synthetic"), "retry_later"],
    // A refused read is an unusable project, never a verified loss of access.
    ["a refused read", platformError("denied"), "capability_unavailable"],
    ["a refused read", new DomainError("denied"), "capability_unavailable"],
  ] as const)("reports %s without access", async (_name, thrown, code) => {
    const f = setup();
    f.signedIn().resolve();
    f.read().reject(thrown);
    await expect(f.owner.signIn(handoff(), password)).rejects.toEqual(
      platformError(code),
    );
  });

  const refused: readonly (readonly [
    string,
    Bootstrap,
    PlatformError["code"],
  ])[] = [
    [
      "membership is missing",
      {
        state: "membership-required",
        mode: "hosted",
        instanceId,
        userId: sessionUser,
      },
      "denied",
    ],
    ["administration is missing", readyBootstrap(), "denied"],
    [
      "the instance differs",
      administrator({ instanceId: "00000000-0000-4000-8000-000000000031" }),
      "duplicate_request_mismatch",
    ],
    [
      "the user differs",
      administrator({
        user: { id: "00000000-0000-4000-8000-000000000031", email: null },
      }),
      "duplicate_request_mismatch",
    ],
    [
      "the bootstrap is local",
      administrator({ mode: "local" }),
      "capability_unavailable",
    ],
  ];
  it.each(refused)(
    "reports no access when %s",
    async (_name, bootstrap, code) => {
      const f = setup();
      void f.complete(bootstrap);
      await expect(f.owner.signIn(handoff(), password)).rejects.toEqual(
        platformError(code),
      );
    },
  );

  describe("verification without sign-in", () => {
    it("starts and verifies a new generation without using the Auth client", async () => {
      const f = setup(),
        caller = new AbortController(),
        pending = f.owner.verify(handoff(), { signal: caller.signal });
      await settle();
      expect(f.order).toEqual(["renew", "read"]);
      expect(f.ensure).toHaveBeenCalledWith({ signal: caller.signal });
      f.read().resolve(administrator());
      const result = await pending;
      expect(result).toEqual(access);
      expect(Object.isFrozen(result)).toBe(true);
      expect(f.signIn).not.toHaveBeenCalled();
    });

    it("shares one operation guard with sign-in and releases it", async () => {
      const f = setup(),
        first = f.owner.verify(handoff());
      await settle();
      await expect(f.owner.signIn(handoff(), password)).rejects.toEqual(
        platformError("retry_later"),
      );
      await expect(f.owner.verify(handoff())).rejects.toEqual(
        platformError("retry_later"),
      );
      expect(f.signIn).not.toHaveBeenCalled();
      expect(f.renew).toHaveBeenCalledOnce();
      f.read().resolve(administrator());
      await expect(first).resolves.toEqual(access);
      f.reset();
      const second = f.owner.signIn(handoff(), password);
      await settle();
      await expect(f.owner.verify(handoff())).rejects.toEqual(
        platformError("retry_later"),
      );
      expect(f.renew).toHaveBeenCalledOnce();
      await f.complete();
      await expect(second).resolves.toEqual(access);
      f.reset();
      f.read().resolve(administrator());
      await expect(f.owner.verify(handoff())).resolves.toEqual(access);
    });

    it.each([
      ["no session", platformError("unauthenticated"), "unauthenticated"],
      [
        "a session still restoring",
        platformError("retry_later"),
        "retry_later",
      ],
      ["a replaced selection", platformError("cancelled"), "cancelled"],
      ["an unknown failure", new Error("Synthetic"), "retry_later"],
    ] as const)(
      "passes on the session's refusal for %s, reads nothing and releases the guard",
      async (_name, thrown, code) => {
        const f = setup();
        f.renew.mockImplementation(() => {
          throw thrown;
        });
        await expect(f.owner.verify(handoff())).rejects.toEqual(
          platformError(code),
        );
        expect(f.ensure).not.toHaveBeenCalled();
        f.renew.mockImplementation(() => ({ ensure: f.ensure }));
        f.read().resolve(administrator());
        await expect(f.owner.verify(handoff())).resolves.toEqual(access);
      },
    );

    it("starts no generation for a cancelled caller, a different project or a malformed handoff", async () => {
      const f = setup(),
        caller = new AbortController();
      caller.abort();
      await expect(
        f.owner.verify(handoff(), { signal: caller.signal }),
      ).rejects.toEqual(platformError("cancelled"));
      await expect(
        f.owner.verify({
          ...handoff(),
          connection: {
            ...browserConnection,
            projectReference: "b".repeat(20),
          },
        }),
      ).rejects.toEqual(platformError("duplicate_request_mismatch"));
      await expect(f.owner.verify({})).rejects.toEqual(
        platformError("invalid_input"),
      );
      expect(f.order).toEqual([]);
    });

    it("reports a refused read as an unusable project, not as removed access", async () => {
      const f = setup();
      f.read().reject(platformError("denied"));
      await expect(f.owner.verify(handoff())).rejects.toEqual(
        platformError("capability_unavailable"),
      );
    });

    it("reports cancellation, not access, when the caller cancels during the read", async () => {
      const f = setup(),
        caller = new AbortController(),
        pending = f.owner.verify(handoff(), { signal: caller.signal });
      await settle();
      caller.abort();
      f.read().resolve(administrator());
      await expect(pending).rejects.toEqual(platformError("cancelled"));
    });

    it.each(refused)(
      "reports no access when %s",
      async (_name, bootstrap, code) => {
        const f = setup();
        f.read().resolve(bootstrap);
        await expect(f.owner.verify(handoff())).rejects.toEqual(
          platformError(code),
        );
      },
    );
  });
});
