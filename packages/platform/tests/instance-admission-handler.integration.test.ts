import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInstanceAdmissionHandler,
  unavailableInstanceAdmissionHandler,
} from "../src/server/instance-admission-handler.js";
import { createHostedServiceExchange } from "../src/server/hosted-service-exchange.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${config.projectReference}.supabase.co`,
  jwt = "synthetic.user.signature";
const body = {
  command: "instance-invitation.join",
  kind: "create-account",
  requestId: id(1),
  invitationId: id(2),
  token: "ab".repeat(32),
  email: "Person@Example.test",
  password: " synthetic password ",
};
const existing = {
  command: body.command,
  kind: "existing-account",
  requestId: id(1),
  invitationId: id(2),
  token: body.token,
};
const enrollment = {
  command: "instance-invitation.enroll",
  requestId: id(1),
  invitationId: id(2),
  instanceId: id(3),
  userId: id(4),
  email: "person@example.test",
  createdAt: "2026-11-15T12:00:00.000Z",
};
const marker = { requestId: id(1), invitationId: id(2), instanceId: id(3) };
const authUser = {
  id: id(4),
  email: "person@example.test",
  role: "authenticated",
  email_confirmed_at: "2026-11-15T12:00:00.000000+00:00",
  app_metadata: { essential_budget_enrollment: marker },
};
const identity = {
  actorId: id(5),
  instanceId: id(3),
  sessionId: id(105),
  email: "existing@example.test",
};
const receipt = {
  command: "instance-invitation.admit",
  requestId: id(1),
  invitationId: id(2),
  instanceId: id(3),
  actorId: id(4),
  invitationVersion: 2,
  scopeRevision: 1,
  acceptedAt: "2026-11-15T12:01:00.000Z",
  membershipCreated: true,
};
const urls = {
  enroll: origin + "/rest/v1/rpc/fn_instance_invitation_enroll",
  admit: origin + "/rest/v1/rpc/fn_instance_invitation_admit",
  identity: origin + "/rest/v1/rpc/fn_instance_admission_identity",
  read: origin + "/auth/v1/admin/users/" + id(4),
  create: origin + "/auth/v1/admin/users",
};
function reply(url: string, value: unknown, status = 200) {
  const response = Response.json(value, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(input: unknown = body, options: RequestInit = {}) {
  return new Request(origin + "/functions/v1/instance-admission", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    ...options,
  });
}
function setup(
  override?: (
    url: string,
    init: RequestInit,
  ) => Response | undefined | Promise<Response | undefined>,
) {
  let present = false;
  const fetch = vi.fn(
    async (url: string, init: RequestInit): Promise<Response> => {
      const custom = await override?.(url, init);
      if (custom) return custom;
      if (url === urls.enroll) return reply(url, enrollment);
      if (url === urls.identity) return reply(url, identity);
      if (url === urls.read)
        return present
          ? reply(url, authUser)
          : reply(url, { error_code: "user_not_found" }, 404);
      if (url === urls.create) {
        present = true;
        return reply(url, authUser);
      }
      if (url === urls.admit)
        return reply(url, {
          ...receipt,
          actorId: JSON.parse(String(init.body)).request.actorId,
        });
      throw new Error("Unexpected synthetic destination");
    },
  );
  const effects = { fetch, now: Date.now };
  const handler = createInstanceAdmissionHandler(config, effects);
  return {
    fetch,
    effects,
    handler,
    setPresent: () => {
      present = true;
    },
  };
}
afterEach(() => vi.useRealTimers());
describe("protected instance admission endpoint", () => {
  it("reserves before creation and attaches privileged credentials only to fixed server destinations", async () => {
    const h = setup(),
      response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(receipt);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.enroll,
      urls.read,
      urls.create,
      urls.admit,
    ]);
    const calls = h.fetch.mock.calls;
    expect(JSON.parse(String(calls[2]![1].body))).toEqual({
      id: id(4),
      email: "person@example.test",
      password: body.password,
      email_confirm: true,
      app_metadata: { essential_budget_enrollment: marker },
    });
    for (const [url, init] of calls) {
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
      expect(init.headers).toMatchObject({ apikey: config.secretKey });
      if ([urls.read, urls.create].includes(url))
        expect(init.headers).toMatchObject({
          Authorization: `Bearer ${config.secretKey}`,
        });
      else {
        expect(init.headers).not.toHaveProperty("Authorization");
        expect(String(init.body)).not.toContain(body.password);
      }
      expect(String(init.body)).not.toContain(body.token);
    }
    expect(JSON.parse(String(calls[3]![1].body)).request).toMatchObject({
      actorId: id(4),
      instanceId: id(3),
      proof: { kind: "enrolled" },
    });
  });
  it("uses a gateway self-read for existing users without account creation or password changes", async () => {
    const h = setup(),
      response = await h.handler(
        request(existing, {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${jwt}`,
          },
        }),
      );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ actorId: id(5) });
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.identity,
      urls.admit,
    ]);
    expect(h.fetch.mock.calls[0]![1].headers).toMatchObject({
      apikey: config.publishableKey,
      Authorization: `Bearer ${jwt}`,
    });
    expect(JSON.stringify(h.fetch.mock.calls[0])).not.toContain(
      config.secretKey,
    );
    expect(
      JSON.parse(String(h.fetch.mock.calls[1]![1].body)).request.proof,
    ).toEqual({ kind: "authenticated", sessionId: id(105) });
  });
  it("reconciles an already created reserved account without resending the password", async () => {
    const h = setup();
    h.setPresent();
    expect((await h.handler(request())).status).toBe(200);
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.enroll,
      urls.read,
      urls.admit,
    ]);
    expect(JSON.stringify(h.fetch.mock.calls)).not.toContain(body.password);
  });
  it.each(["lost", "conflict", "malformed"])(
    "reconciles exactly once by reserved ID after %s creation reply",
    async (kind) => {
      let created = false;
      const h = setup((url) => {
        if (url === urls.create) {
          created = true;
          if (kind === "lost") throw new Error("uncertain synthetic create");
          return reply(
            url,
            kind === "conflict"
              ? { error_code: "user_already_exists" }
              : { ...authUser, id: id(9) },
            kind === "conflict" ? 422 : 200,
          );
        }
        if (url === urls.read && created) return reply(url, authUser);
        return undefined;
      });
      expect((await h.handler(request())).status).toBe(200);
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.enroll,
        urls.read,
        urls.create,
        urls.read,
        urls.admit,
      ]);
    },
  );
  it.each([
    ["email_exists", "duplicate_identity", 409],
    ["weak_password", "invalid_input", 400],
    ["unexpected_failure", "transport_outcome_unknown", 503],
  ] as const)(
    "does not replace an absent reserved account after %s",
    async (code, expected, status) => {
      const h = setup((url) =>
        url === urls.create
          ? reply(url, { error_code: code, msg: body.password }, 422)
          : undefined,
      );
      const response = await h.handler(request());
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code: expected });
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.enroll,
        urls.read,
        urls.create,
        urls.read,
      ]);
    },
  );
  it("does not silently repeat an uncertain create when exact-ID read remains absent", async () => {
    const h = setup((url) => {
      if (url === urls.create) throw new Error(body.password);
      return undefined;
    });
    const response = await h.handler(request());
    expect(await response.json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.create),
    ).toHaveLength(1);
    expect(h.fetch.mock.calls.some(([url]) => url === urls.admit)).toBe(false);
  });
  it.each([
    null,
    { ...enrollment, requestId: id(9) },
    { ...enrollment, invitationId: id(9) },
    { ...enrollment, email: "other@example.test" },
    { ...enrollment, token: "private" },
  ])("rejects uncorrelated enrollment %# before Auth", async (value) => {
    const h = setup((url) =>
      url === urls.enroll ? reply(url, value) : undefined,
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    null,
    { ...authUser, id: id(9) },
    { ...authUser, email: "other@example.test" },
    { ...authUser, email_confirmed_at: null },
    { ...authUser, app_metadata: {} },
    {
      ...authUser,
      app_metadata: {
        essential_budget_enrollment: { ...marker, requestId: id(9) },
      },
    },
  ])(
    "rejects unrelated Auth identity %# without credentials update",
    async (value) => {
      const h = setup((url) =>
        url === urls.read ? reply(url, value) : undefined,
      );
      expect(await (await h.handler(request())).json()).toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.enroll,
        urls.read,
      ]);
    },
  );
  it("does not treat an arbitrary 404 as proof the reserved account is absent", async () => {
    const h = setup((url) =>
      url === urls.read ? reply(url, { message: "not found" }, 404) : undefined,
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["enroll", "EB_DENIED", "denied"],
    ["admit", "EB_DENIED", "denied"],
    ["admit", "EB_UNAUTHENTICATED", "unauthenticated"],
  ] as const)(
    "preserves authoritative %s refusal %s",
    async (endpoint, message, code) => {
      const h = setup((url) =>
        url === urls[endpoint]
          ? reply(url, { code: "42501", message, detail: body.password }, 403)
          : undefined,
      );
      const response = await h.handler(request());
      expect(await response.json()).toMatchObject({ code });
      expect(
        h.fetch.mock.calls.some(
          ([url, init]) =>
            url.includes("/admin/users/") && init.method === "DELETE",
        ),
      ).toBe(false);
    },
  );
  it.each([
    null,
    { ...receipt, requestId: id(9) },
    { ...receipt, actorId: id(9) },
    { ...receipt, instanceId: id(9) },
    { ...receipt, token: "private" },
  ])("retains unknown outcome for invalid final receipt %#", async (value) => {
    const h = setup((url) =>
      url === urls.admit ? reply(url, value) : undefined,
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
  });
  it.each([
    null,
    {},
    { ...body, actorId: id(4) },
    { ...body, tokenDigest: "cd".repeat(32) },
    { ...body, role: "administrator" },
    { ...existing, password: body.password },
  ])("rejects hostile public input %# without effects", async (value) => {
    const h = setup();
    expect(await (await h.handler(request(value))).json()).toMatchObject({
      code: "invalid_input",
    });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("requires an existing session token before the first remote read", async () => {
    const h = setup();
    expect((await h.handler(request(existing))).status).toBe(401);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("preserves an actual gateway session refusal", async () => {
    const h = setup((url) =>
      url === urls.identity
        ? reply(url, { code: "42501", message: "EB_UNAUTHENTICATED" }, 403)
        : undefined,
    );
    expect(
      (
        await h.handler(
          request(existing, {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${jwt}`,
            },
          }),
        )
      ).status,
    ).toBe(401);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects malformed gateway identity before privileged finalization", async () => {
    const h = setup((url) =>
      url === urls.identity
        ? reply(url, { ...identity, role: "administrator" })
        : undefined,
    );
    expect(
      await (
        await h.handler(
          request(existing, {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${jwt}`,
            },
          }),
        )
      ).json(),
    ).toMatchObject({ code: "transport_outcome_unknown" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("handles preflight and rejects other methods without IO", async () => {
    const h = setup();
    expect(
      (await h.handler(new Request(origin, { method: "OPTIONS" }))).status,
    ).toBe(204);
    expect((await h.handler(new Request(origin))).status).toBe(405);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("bounds malformed and oversized request bodies without IO", async () => {
    const h = setup();
    for (const value of ["not JSON", " ".repeat(16385)])
      expect((await h.handler(request(body, { body: value }))).status).toBe(
        400,
      );
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("captures caller effect methods before later replacement", async () => {
    const h = setup();
    h.effects.fetch = vi.fn(async () => {
      throw new Error("replaced");
    });
    expect((await h.handler(request())).status).toBe(200);
    expect(h.fetch).toHaveBeenCalledTimes(4);
    expect(h.effects.fetch).not.toHaveBeenCalled();
  });
  it("aborts before effects when the incoming request is already cancelled", async () => {
    const h = setup(),
      controller = new AbortController();
    controller.abort();
    expect(
      await (
        await h.handler(request(body, { signal: controller.signal }))
      ).json(),
    ).toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("bounds a hung privileged request and cleans every timer", async () => {
    vi.useFakeTimers();
    const h = setup(() => new Promise(() => {}));
    const pending = h.handler(request());
    await vi.advanceTimersByTimeAsync(10000);
    expect((await pending).status).toBe(503);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not finalize membership after cancellation during account creation", async () => {
    let finish: ((response: Response) => void) | undefined;
    const h = setup((url) =>
      url === urls.create
        ? new Promise<Response>((resolve) => {
            finish = resolve;
          })
        : undefined,
    );
    const controller = new AbortController();
    const pending = h.handler(request(body, { signal: controller.signal }));
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    controller.abort();
    expect(await (await pending).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    finish?.(reply(urls.create, authUser));
    await Promise.resolve();
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.enroll,
      urls.read,
      urls.create,
    ]);
    expect(h.fetch.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(
      true,
    );
  });
  it("bounds Auth response bytes before accepting identity or creating another account", async () => {
    const h = setup((url) =>
      url === urls.read
        ? reply(url, {
            ...authUser,
            user_metadata: { oversized: "x".repeat(16385) },
          })
        : undefined,
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.enroll,
      urls.read,
    ]);
  });
  it("fails closed if server configuration cannot be loaded", async () => {
    const response = await unavailableInstanceAdmissionHandler();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "capability_unavailable",
    });
  });
  it("restricts the privileged Auth exchange before attaching its Bearer credential", async () => {
    const fetch = vi.fn(async (url: string) => reply(url, {}));
    const exchange = createHostedServiceExchange(
      config,
      { fetch, now: Date.now },
      new AbortController().signal,
    );
    for (const extra of [
      { url: urls.read, method: "DELETE" as const },
      { url: urls.read, method: "GET" as const, body: "private" },
      {
        url: urls.read,
        method: "GET" as const,
        contentType: "application/json" as const,
      },
      {
        url: urls.create,
        method: "POST" as const,
        immutableUpload: true as const,
      },
      { url: urls.create, method: "POST" as const, userToken: jwt },
      { url: origin + "/auth/v1/recover", method: "POST" as const },
    ])
      await expect(
        exchange.send({ ...extra, response: { kind: "auth-administration" } }),
      ).rejects.toThrow("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("refuses redirected responses before trusting enrollment", async () => {
    const h = setup((url) => {
      const response = reply(url, enrollment);
      Object.defineProperty(response, "redirected", { value: true });
      return response;
    });
    expect(await (await h.handler(request())).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
});
