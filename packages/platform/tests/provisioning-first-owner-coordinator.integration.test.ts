import { isDeepStrictEqual } from "node:util";
import { expect, it } from "vitest";
import { z } from "zod";
import { markProvisioningFirstOwnerDispatched as dispatch } from "@essential-budget/core/hosted-provisioning-first-owner";
import { createProvisioningFirstOwnerCoordinator as create } from "../src/server/provisioning-first-owner-coordinator.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  provisioningFirstOwnerCatalog,
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerPrepare,
  provisioningFirstOwnerClaim,
  provisioningFirstOwnerFinalize,
} from "../src/server/provisioning-first-owner-sql.js";
import {
  firstOwnerBuild,
  firstOwnerIntent,
  firstOwnerRecord,
  origin,
  record,
  credential,
  currentProject,
  instanceId,
} from "./provisioning-first-owner-fixture.js";
const signal = () => new AbortController().signal;
const querySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
});
const createSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  password: z.string(),
  email_confirm: z.literal(true),
  app_metadata: z.object({
    essential_budget_setup_owner: z.strictObject({
      requestId: z.uuid(),
      originId: z.uuid(),
      instanceId: z.uuid(),
    }),
  }),
});
const publicKey = "sb_publishable_" + "p".repeat(24),
  secretKey = "sb_secret_" + "s".repeat(24),
  password = "Synthetic first-owner password";
const completed = (owner = dispatch(firstOwnerRecord())) => ({
  ...owner,
  provisionedAt: "2026-11-17T12:00:02.000Z",
});
function originalAuth() {
  const owner = firstOwnerRecord();
  return {
    id: owner.userId,
    email: owner.intent.email,
    role: "authenticated",
    email_confirmed_at: "2026-11-17T12:00:01Z",
    app_metadata: {
      essential_budget_setup_owner: {
        requestId: owner.intent.requestId,
        originId: owner.intent.originId,
        instanceId: owner.instanceId,
      },
    },
  };
}
function fixture(configuration: unknown = {}) {
  const lifetime = new AbortController(),
    build = firstOwnerBuild(),
    calls: { url: string; init: RequestInit }[] = [];
  const state = {
    column: false,
    owner: null as unknown,
    auth: null as unknown,
    authStatus: 200,
    authReply: undefined as unknown,
    authConfig: { disable_signup: true } as unknown,
    origin: { ...origin },
    prepares: 0,
    claims: 0,
    permits: 0,
    finalizes: 0,
    authReads: 0,
    authPosts: 0,
    signupReads: 0,
    claimReply: undefined as unknown,
    finalizeReply: undefined as unknown,
    onProject: async () => {},
    onSignup: async () => {},
    onPrepare: async () => {},
    onClaim: async () => {},
    onAuthGet: async () => {},
    onAuthPost: async () => {},
    onFinalize: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let body: unknown, status: number;
      if (url.includes(".supabase.co/auth/v1/admin/users")) {
        expect(new Headers(init.headers).get("apikey")).toBe(secretKey);
        expect(new Headers(init.headers).get("authorization")).toBe(
          "Bearer " + secretKey,
        );
        expect(init.redirect).toBe("error");
        expect(init.cache).toBe("no-store");
        if (init.method === "GET") {
          expect(url.endsWith("/" + firstOwnerRecord().userId)).toBe(true);
          state.authReads++;
          await state.onAuthGet();
          status = state.auth === null ? 404 : 200;
          body = state.auth === null ? { code: "user_not_found" } : state.auth;
        } else {
          expect(init.method).toBe("POST");
          expect(url.endsWith("/users")).toBe(true);
          state.authPosts++;
          const input = createSchema.parse(JSON.parse(String(init.body)));
          if (state.authStatus === 200)
            state.auth = {
              ...originalAuth(),
              id: input.id,
              email: input.email,
              app_metadata: input.app_metadata,
            };
          await state.onAuthPost();
          status = state.authStatus;
          body = state.authReply === undefined ? state.auth : state.authReply;
        }
      } else if (init.method === "GET") {
        status = 200;
        if (url.endsWith("/config/auth")) {
          state.signupReads++;
          await state.onSignup();
          body = state.authConfig;
        } else if (url.endsWith("/api-keys?reveal=true"))
          body = [
            { name: "default", type: "publishable", api_key: publicKey },
            { name: "default", type: "secret", api_key: secretKey },
          ];
        else {
          await state.onProject();
          body = currentProject;
        }
      } else {
        const request = querySchema.parse(JSON.parse(String(init.body)));
        status = 201;
        if (request.query === provisioningOriginRead)
          body = [
            {
              format: 1,
              origin_id: state.origin.originId,
              created_at: state.origin.createdAt,
              intent: state.origin.intent,
              project: state.origin.project,
            },
          ];
        else if (request.query === provisioningFirstOwnerCatalog)
          body = state.column ? [{ supported: true }] : [];
        else if (request.query === provisioningFirstOwnerRead)
          body = [
            {
              owner: state.owner,
              empty: state.owner === null,
              instance_id: instanceId,
            },
          ];
        else {
          expect(request.query).toBe(provisioningFirstOwnerApply);
          expect(request.read_only).toBe(false);
          const data = JSON.parse(request.parameters[1]!) as {
            previous: unknown;
            next: unknown;
          };
          if (request.parameters[0] === provisioningFirstOwnerPrepare) {
            state.prepares++;
            state.column = true;
            state.owner ??= firstOwnerRecord();
            await state.onPrepare();
            body = [{ owner: state.owner }];
          } else if (request.parameters[0] === provisioningFirstOwnerClaim) {
            state.claims++;
            let granted: unknown = null;
            if (
              isDeepStrictEqual(state.owner, data.previous) &&
              state.auth === null
            ) {
              state.owner = data.next;
              granted = state.owner;
              state.permits++;
            }
            await state.onClaim();
            body =
              state.claimReply === undefined
                ? [{ owner: granted }]
                : state.claimReply;
          } else {
            expect(request.parameters[0]).toBe(provisioningFirstOwnerFinalize);
            state.finalizes++;
            let receipt: unknown = null;
            if (isDeepStrictEqual(state.owner, data.previous)) {
              state.owner = completed();
              receipt = state.owner;
            }
            await state.onFinalize();
            body =
              state.finalizeReply === undefined
                ? [{ owner: receipt }]
                : state.finalizeReply;
          }
        }
      }
      const response = Response.json(body, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const coordinator = create(build, configuration, effects, lifetime.signal);
  return {
    state,
    calls,
    lifetime,
    build,
    effects,
    coordinator,
    run: (input: unknown = password, caller = signal()) =>
      coordinator.provision(
        origin,
        record,
        firstOwnerIntent(),
        credential,
        input,
        caller,
      ),
    renew: () => create(firstOwnerBuild(), configuration, effects, signal()),
  };
}
function reserve(f: ReturnType<typeof fixture>, dispatched = true) {
  f.state.column = true;
  f.state.owner = dispatched
    ? dispatch(firstOwnerRecord())
    : firstOwnerRecord();
}
it("creates the reserved identity only after a committed claim and returns explicit accepted password outcome", async () => {
  const f = fixture();
  f.state.onAuthPost = async () => {
    expect(f.state.permits).toBe(1);
    expect(f.state.owner).toEqual(dispatch(firstOwnerRecord()));
    expect(f.state.signupReads).toBe(2);
  };
  expect(await f.run()).toEqual({
    owner: completed(),
    passwordOutcome: "accepted",
  });
  expect(f.state.authPosts).toBe(1);
  expect(f.state.authReads).toBe(1);
  expect(f.state.finalizes).toBe(1);
  expect(JSON.stringify(f.state.owner)).not.toContain(password);
  expect(JSON.stringify(f.state.owner)).not.toContain(secretKey);
  const writes = f.calls.filter((call) => call.url.includes("/database/query"));
  expect(
    writes.every(
      (call) =>
        !String(call.init.body).includes(password) &&
        !String(call.init.body).includes(secretKey),
    ),
  ).toBe(true);
});
it("captures build, effects, intent, credential and transient password before asynchronous work", async () => {
  const f = fixture(),
    token = { ...credential },
    selected = { ...firstOwnerIntent() };
  f.state.onPrepare = async () => {
    f.build.buildId = "c".repeat(64);
    f.build.migrations.migrations[0]!.sha256 = "c".repeat(64);
    selected.email = "different@example.invalid";
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replacement");
    };
  };
  expect(
    (
      await f.coordinator.provision(
        origin,
        record,
        selected,
        token,
        password,
        signal(),
      )
    ).passwordOutcome,
  ).toBe("accepted");
  expect(
    f.calls
      .filter((call) => call.url.startsWith("https://api.supabase.com"))
      .every(
        (call) =>
          new Headers(call.init.headers).get("authorization") ===
          "Bearer " + credential.managementToken,
      ),
  ).toBe(true);
});
it("reads independent current keys and Auth settings concurrently", async () => {
  const f = fixture();
  f.state.onSignup = async () => {
    expect(
      f.calls.some((call) => call.url.endsWith("/api-keys?reveal=true")),
    ).toBe(true);
  };
  await f.run();
});
it.each([false, null])(
  "unconfigured signup setting %s refuses before Auth access or claim",
  async (value) => {
    const f = fixture();
    f.state.authConfig = { disable_signup: value };
    await expect(f.run()).rejects.toThrow("recovery_required");
    expect(f.state.claims).toBe(0);
    expect(f.state.authReads).toBe(0);
  },
);
it("a changed signup setting is rechecked after Auth absence before claiming", async () => {
  const f = fixture();
  f.state.onAuthGet = async () => {
    f.state.authConfig = { disable_signup: false };
  };
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.claims).toBe(0);
  expect(f.state.authPosts).toBe(0);
});
it("missing password can preserve a reservation but cannot consume its creation attempt", async () => {
  const f = fixture();
  await expect(
    f.coordinator.provision(
      origin,
      record,
      firstOwnerIntent(),
      credential,
      undefined,
      signal(),
    ),
  ).rejects.toThrow("invalid_input");
  expect(f.state.owner).toEqual(firstOwnerRecord());
  expect(f.state.claims).toBe(0);
});
it("invalid transient passwords and replaced setup intent fail before network work", async () => {
  const f = fixture();
  await expect(f.run("")).rejects.toThrow(/^invalid_input$/);
  await expect(
    f.coordinator.provision(
      origin,
      record,
      {
        ...firstOwnerIntent(),
        originId: "00000000-0000-4000-8000-000000000099",
      },
      credential,
      password,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
});
it("a dispatched existing account resumes without applying a newly supplied password", async () => {
  const f = fixture();
  reserve(f);
  f.state.auth = originalAuth();
  expect(await f.run("A different password")).toEqual({
    owner: completed(),
    passwordOutcome: "unchanged",
  });
  expect(f.state.authPosts).toBe(0);
  expect(f.state.claims).toBe(0);
});
it("completed history returns without Auth or key access and cannot imply a password change", async () => {
  const f = fixture();
  reserve(f);
  f.state.owner = completed();
  f.state.authConfig = { disable_signup: false };
  expect(await f.run()).toEqual({
    owner: completed(),
    passwordOutcome: "unchanged",
  });
  expect(f.state.authReads).toBe(0);
  expect(f.state.signupReads).toBe(0);
  expect(f.calls.some((call) => call.url.includes("api-keys"))).toBe(false);
});
it("an absent account after a loaded dispatch marker remains recovery-required", async () => {
  const f = fixture();
  reserve(f);
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.authReads).toBe(1);
  expect(f.state.authPosts).toBe(0);
  expect(f.state.finalizes).toBe(0);
});
it("an undispatched existing identity cannot be silently adopted even with matching metadata", async () => {
  const f = fixture();
  reserve(f, false);
  f.state.auth = originalAuth();
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.claims).toBe(0);
  expect(f.state.authPosts).toBe(0);
  expect(f.state.finalizes).toBe(0);
});
it("a foreign identity returned for the reserved UUID cannot be finalized", async () => {
  const f = fixture();
  reserve(f);
  f.state.auth = { ...originalAuth(), email: "different@example.invalid" };
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.finalizes).toBe(0);
});
it("a committed Auth creation with a lost reply reconciles once and preserves password uncertainty", async () => {
  const f = fixture();
  f.state.onAuthPost = async () => {
    throw new Error("private lost creation response");
  };
  expect(await f.run()).toEqual({
    owner: completed(),
    passwordOutcome: "uncertain",
  });
  expect(f.state.authPosts).toBe(1);
  expect(f.state.authReads).toBe(2);
});
it("unobserved Auth creation never retries its POST or finalizes an absent account", async () => {
  const f = fixture();
  f.state.onAuthPost = async () => {
    f.state.auth = null;
    throw new Error("private uncertain failure");
  };
  await expect(f.run()).rejects.toThrow(/^recovery_required$/);
  expect(f.state.authPosts).toBe(1);
  expect(f.state.authReads).toBe(2);
  expect(f.state.finalizes).toBe(0);
  f.state.onAuthPost = async () => {};
  await expect(
    f
      .renew()
      .provision(
        origin,
        record,
        firstOwnerIntent(),
        credential,
        password,
        signal(),
      ),
  ).rejects.toThrow("recovery_required");
  expect(f.state.authPosts).toBe(1);
});
it.each([
  [422, { code: "weak_password" }, "invalid_input"],
  [422, { code: "email_exists" }, "recovery_required"],
  [401, { private: "detail" }, "capability_unavailable"],
  [429, {}, "retry_later"],
  [500, {}, "recovery_required"],
] as const)(
  "creation refusal %s retains its stable outcome without retrying",
  async (status, reply, code) => {
    const f = fixture();
    f.state.authStatus = status;
    f.state.authReply = reply;
    await expect(f.run()).rejects.toThrow(new RegExp("^" + code + "$"));
    expect(f.state.authPosts).toBe(1);
    expect(f.state.finalizes).toBe(0);
    expect(f.state.owner).toEqual(dispatch(firstOwnerRecord()));
  },
);
it("a malformed successful creation response requires exact-ID reconciliation", async () => {
  const f = fixture();
  f.state.authReply = { private: "wrong receipt" };
  expect((await f.run()).passwordOutcome).toBe("uncertain");
  expect(f.state.authReads).toBe(2);
});
it("a lost claim reply sends no Auth POST and recovery retains the uncertainty", async () => {
  const f = fixture();
  f.state.onClaim = async () => {
    throw new Error("private lost claim");
  };
  await expect(f.run()).rejects.toThrow("retry_later");
  expect(f.state.authPosts).toBe(0);
  f.state.onClaim = async () => {};
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.claims).toBe(1);
  expect(f.state.authPosts).toBe(0);
});
it("a competing completed claim is recovered without substituting another creation permit", async () => {
  const f = fixture();
  f.state.claimReply = [{ owner: null }];
  f.state.onClaim = async () => {
    f.state.owner = completed();
    f.state.auth = originalAuth();
  };
  expect((await f.run()).passwordOutcome).toBe("unchanged");
  expect(f.state.authPosts).toBe(0);
});
it("a competing pending claim can reconcile its existing account without a new POST", async () => {
  const f = fixture();
  f.state.claimReply = [{ owner: null }];
  f.state.onClaim = async () => {
    f.state.auth = originalAuth();
  };
  expect((await f.run()).passwordOutcome).toBe("unchanged");
  expect(f.state.authPosts).toBe(0);
});
it("a lost finalization reply resumes completed history without another Auth request", async () => {
  const f = fixture();
  f.state.onFinalize = async () => {
    throw new Error("private lost finalization");
  };
  await expect(f.run()).rejects.toThrow("retry_later");
  expect(f.state.authPosts).toBe(1);
  f.state.onFinalize = async () => {};
  expect((await f.run("new synthetic input")).passwordOutcome).toBe(
    "unchanged",
  );
  expect(f.state.authPosts).toBe(1);
  expect(f.state.authReads).toBe(1);
});
it("final SQL refusal cannot be converted into a successful Auth-only result", async () => {
  const f = fixture();
  f.state.finalizeReply = [{ owner: null }];
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.authPosts).toBe(1);
});
it.each(["caller", "owner"] as const)(
  "%s retirement after Auth creation suppresses finalization and allows later exact recovery",
  async (who) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onAuthPost = async () => {
      (who === "caller" ? caller : f.lifetime).abort();
    };
    await expect(f.run(password, caller.signal)).rejects.toThrow("cancelled");
    expect(f.state.finalizes).toBe(0);
    f.state.onAuthPost = async () => {};
    expect(
      (
        await f
          .renew()
          .provision(
            origin,
            record,
            firstOwnerIntent(),
            credential,
            password,
            signal(),
          )
      ).passwordOutcome,
    ).toBe("unchanged");
    expect(f.state.authPosts).toBe(1);
  },
);
it("a stalled Auth read has a bounded deadline and no creation attempt", async () => {
  const f = fixture({ timeoutMs: 30 });
  f.state.onAuthGet = () => new Promise(() => {});
  await expect(f.run()).rejects.toThrow("retry_later");
  expect(f.state.claims).toBe(0);
  expect(f.state.authPosts).toBe(0);
});
it("already retired ownership prevents all network work", async () => {
  const f = fixture();
  f.lifetime.abort();
  await expect(f.run()).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});
it("concurrent setup owners can issue only one Auth creation POST", async () => {
  const f = fixture(),
    other = f.renew(),
    results = await Promise.allSettled([
      f.run(),
      other.provision(
        origin,
        record,
        firstOwnerIntent(),
        credential,
        password,
        signal(),
      ),
    ]);
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  expect(f.state.permits).toBe(1);
  expect(f.state.authPosts).toBe(1);
  expect(f.state.owner).toEqual(completed());
});
it.each(["missing", "undispatched", "pending"] as const)(
  "a null claim with %s remote progress never becomes a local permit",
  async (state) => {
    const f = fixture();
    f.state.claimReply = [{ owner: null }];
    f.state.onClaim = async () => {
      f.state.owner =
        state === "missing"
          ? null
          : state === "undispatched"
            ? firstOwnerRecord()
            : dispatch(firstOwnerRecord());
    };
    await expect(f.run()).rejects.toThrow("recovery_required");
    expect(f.state.authPosts).toBe(0);
    expect(f.state.finalizes).toBe(0);
  },
);
it("retirement during outer HTTP cleanup suppresses a completed provisioning result", async () => {
  const f = fixture();
  f.state.onFinalize = async () => {
    const outer = f.calls.find((call) => call.url.endsWith("/config/auth"))!
      .init.signal!;
    outer.addEventListener(
      "abort",
      () => queueMicrotask(() => f.lifetime.abort()),
      { once: true },
    );
  };
  await expect(f.run()).rejects.toThrow("cancelled");
  expect(f.state.owner).toEqual(completed());
});
