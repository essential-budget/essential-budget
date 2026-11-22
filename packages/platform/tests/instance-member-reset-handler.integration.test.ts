import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInstanceMemberResetHandler,
  unavailableInstanceMemberResetHandler,
} from "../src/server/instance-member-reset-handler.js";
import {
  createHostedServiceExchange,
  type HostedServiceRequest,
} from "../src/server/hosted-service-exchange.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${config.projectReference}.supabase.co`;
const redeem = {
  command: "instance-member-reset.redeem",
  resetId: id(1),
  requestId: id(2),
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const recover = {
  command: "instance-member-reset.recover",
  resetId: id(1),
  requestId: id(2),
  token: redeem.token,
};
const base = {
  command: "instance-member-reset.result",
  resetId: id(1),
  requestId: id(2),
  instanceId: id(3),
};
const absent = { ...base, state: "absent" };
const attempting = {
  ...base,
  state: "attempting",
  attemptedAt: "2026-11-16T12:00:00.000Z",
};
const committed = {
  ...attempting,
  state: "committed",
  committedAt: "2026-11-16T12:00:01.000Z",
};
const refused = {
  ...attempting,
  state: "refused",
  refusedAt: "2026-11-16T12:00:01.000Z",
};
const permit = {
  dispatch: true,
  protocolVersion: 1,
  targetUserId: id(4),
  attemptToken: id(5),
  outcome: attempting,
};
const urls = {
  read: origin + "/rest/v1/rpc/fn_instance_member_reset_read",
  reserve: origin + "/rest/v1/rpc/fn_instance_member_reset_reserve",
  refuse: origin + "/rest/v1/rpc/fn_instance_member_reset_refuse",
  health: origin + "/auth/v1/health",
  auth: origin + "/auth/v1/admin/users/" + id(4),
};
type State = "absent" | "attempting" | "committed" | "refused";
function reply(url: string, value: unknown, status = 200) {
  const r = Response.json(value, { status });
  Object.defineProperty(r, "url", { value: url });
  return r;
}
function request(value: unknown = redeem, options: RequestInit = {}) {
  return new Request(origin + "/functions/v1/instance-member-reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
    ...options,
  });
}
function setup(
  override?: (
    url: string,
    init: RequestInit,
    control: { state(value: State): void },
  ) => Response | undefined | Promise<Response | undefined>,
) {
  let state: State = "absent";
  const control = {
    state(value: State) {
      state = value;
    },
  };
  const outcome = () =>
    state === "absent"
      ? absent
      : state === "attempting"
        ? attempting
        : state === "committed"
          ? committed
          : refused;
  const fetch = vi.fn(
    async (url: string, init: RequestInit): Promise<Response> => {
      const custom = await override?.(url, init, control);
      if (custom) return custom;
      if (url === urls.read) return reply(url, outcome());
      if (url === urls.health) return reply(url, { version: "v2.198.0-rc.42" });
      if (url === urls.reserve) {
        if (state !== "absent")
          return reply(url, {
            dispatch: false,
            protocolVersion: 1,
            outcome: outcome(),
          });
        state = "attempting";
        return reply(url, permit);
      }
      if (url === urls.auth) {
        state = "committed";
        return reply(url, { id: id(4) });
      }
      if (url === urls.refuse) {
        if (state === "attempting") state = "refused";
        return reply(url, outcome());
      }
      throw new Error("Unexpected synthetic reset destination");
    },
  );
  const effects = { fetch, now: Date.now };
  return {
    fetch,
    effects,
    handler: createInstanceMemberResetHandler(config, effects),
    state: control.state,
  };
}
afterEach(() => vi.useRealTimers());
describe("protected member reset endpoint", () => {
  it("checks compatibility, reserves once, dispatches once and returns only authoritative original state", async () => {
    const h = setup();
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(committed);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.read,
      urls.health,
      urls.reserve,
      urls.auth,
      urls.refuse,
    ]);
    for (const [url, init] of h.fetch.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
      expect(String(init.body)).not.toContain(redeem.token);
      if (url === urls.health) {
        expect(init.headers).toEqual({ apikey: config.publishableKey });
        expect(init.body).toBeUndefined();
      } else expect(init.headers).toMatchObject({ apikey: config.secretKey });
      if (url === urls.auth) {
        expect(init.method).toBe("PUT");
        expect(init.headers).toMatchObject({
          Authorization: `Bearer ${config.secretKey}`,
        });
        expect(JSON.parse(String(init.body))).toEqual({
          password: redeem.password,
          app_metadata: {
            eb_instance_member_reset: {
              resetId: id(1),
              requestId: id(2),
              attemptToken: id(5),
            },
          },
        });
      } else if (url !== urls.health) {
        expect(init.headers).not.toHaveProperty("Authorization");
        expect(JSON.parse(String(init.body))).toEqual({
          request: {
            resetId: id(1),
            requestId: id(2),
            tokenDigest: instanceInvitationTokenDigest(redeem.token),
          },
        });
        expect(String(init.body)).not.toContain(redeem.password);
      }
    }
  });
  it.each(["absent", "attempting", "committed", "refused"] as const)(
    "recovers %s with one read and no health, reservation, settlement or password request",
    async (state) => {
      const h = setup();
      h.state(state);
      const response = await h.handler(request(recover));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ state });
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([urls.read]);
    },
  );
  it.each(["attempting", "committed", "refused"] as const)(
    "returns an existing %s original without another dispatch",
    async (state) => {
      const h = setup();
      h.state(state);
      const response = await h.handler(request());
      expect(await response.json()).toMatchObject({ state });
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([urls.read]);
    },
  );
  it("does not dispatch when a concurrent reservation already won", async () => {
    const h = setup((url) =>
      url === urls.reserve
        ? reply(url, {
            dispatch: false,
            protocolVersion: 1,
            outcome: attempting,
          })
        : undefined,
    );
    expect(await (await h.handler(request())).json()).toEqual(attempting);
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.read,
      urls.health,
      urls.reserve,
    ]);
  });
  it("permits only one password request from concurrent identical redemptions", async () => {
    const h = setup();
    const responses = await Promise.all([
      h.handler(request()),
      h.handler(request()),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.auth),
    ).toHaveLength(1);
  });
  it.each([{ version: "v2.197.0" }, { version: "v2.198.0" }, {}])(
    "refuses unsupported health before reserving: %j",
    async (body) => {
      const h = setup((url) =>
        url === urls.health ? reply(url, body) : undefined,
      );
      const response = await h.handler(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: "capability_unavailable",
      });
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.read,
        urls.health,
      ]);
    },
  );
  it.each([400, 403, 422, 429, 500])(
    "settles an Auth %s as refused only after the SQL fence",
    async (status) => {
      const h = setup((url) =>
        url === urls.auth
          ? reply(url, { message: redeem.password }, status)
          : undefined,
      );
      const response = await h.handler(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(refused);
      expect(
        h.fetch.mock.calls.filter(([url]) => url === urls.auth),
      ).toHaveLength(1);
      expect(h.fetch.mock.calls.at(-1)?.[0]).toBe(urls.refuse);
    },
  );
  it("preserves a commit even when its Auth response is lost", async () => {
    const h = setup((url, _init, control) => {
      if (url === urls.auth) {
        control.state("committed");
        throw new Error(redeem.password + config.secretKey);
      }
      return undefined;
    });
    expect(await (await h.handler(request())).json()).toEqual(committed);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.auth),
    ).toHaveLength(1);
  });
  it("finalizes independently after cancellation during a committed password request", async () => {
    const parent = new AbortController();
    let independent = false;
    const h = setup((url, init, control) => {
      if (url === urls.auth) {
        control.state("committed");
        parent.abort();
        throw new Error("Synthetic cancelled response");
      }
      if (url === urls.refuse) independent = !init.signal?.aborted;
      return undefined;
    });
    expect(
      await (
        await h.handler(request(redeem, { signal: parent.signal }))
      ).json(),
    ).toEqual(committed);
    expect(independent).toBe(true);
  });
  it("fences a timed-out request without retrying Auth", async () => {
    vi.useFakeTimers();
    const h = setup((url) =>
      url === urls.auth ? new Promise<Response>(() => {}) : undefined,
    );
    const result = h.handler(request());
    await vi.advanceTimersByTimeAsync(10001);
    const response = await result;
    expect(await response.json()).toEqual(refused);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.auth),
    ).toHaveLength(1);
  });
  it("preserves uncertainty when terminal finalization cannot be reached", async () => {
    const h = setup((url) => {
      if (url === urls.refuse) throw new Error(redeem.token + config.secretKey);
      return undefined;
    });
    const response = await h.handler(request());
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({
      code: "transport_outcome_unknown",
    });
    for (const secret of [redeem.token, redeem.password, config.secretKey])
      expect(body).not.toContain(secret);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.auth),
    ).toHaveLength(1);
    h.fetch.mockClear();
    expect(await (await h.handler(request(recover))).json()).toEqual(committed);
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([urls.read]);
  });
  it.each([
    attempting,
    absent,
    { ...committed, requestId: id(9) },
    { ...committed, instanceId: id(9) },
  ])(
    "never reports an invalid finalization as terminal: %j",
    async (outcome) => {
      const h = setup((url) =>
        url === urls.refuse ? reply(url, outcome) : undefined,
      );
      expect(await (await h.handler(request())).json()).toMatchObject({
        code: "transport_outcome_unknown",
      });
    },
  );
  it.each([
    { ...permit, attemptToken: "bad" },
    { ...permit, protocolVersion: 2 },
    { ...permit, outcome: { ...attempting, instanceId: id(9) } },
  ])(
    "refuses a malformed or cross-instance permit before Auth: %j",
    async (value) => {
      const h = setup((url) =>
        url === urls.reserve ? reply(url, value) : undefined,
      );
      expect(await (await h.handler(request())).json()).toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(h.fetch.mock.calls.some(([url]) => url === urls.auth)).toBe(false);
    },
  );
  it.each([
    null,
    {},
    { ...recover, password: "forbidden" },
    { ...redeem, tokenDigest: "cd".repeat(32) },
  ])("refuses invalid input without external effects: %j", async (value) => {
    const h = setup();
    const response = await h.handler(request(value));
    expect(response.status).toBe(400);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("bounds JSON and handles method, CORS, cancellation and unavailable setup", async () => {
    const h = setup();
    expect(
      (await h.handler(request(null, { body: "x".repeat(17000) }))).status,
    ).toBe(400);
    expect(
      (
        await h.handler(
          request(null, { headers: { "Content-Type": "text/plain" } }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await h.handler(request(null, { method: "GET", body: null }))).status,
    ).toBe(405);
    expect(
      (await h.handler(request(null, { method: "OPTIONS", body: null })))
        .status,
    ).toBe(204);
    const parent = new AbortController();
    parent.abort();
    expect(
      await (
        await h.handler(request(redeem, { signal: parent.signal }))
      ).json(),
    ).toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
    expect((await unavailableInstanceMemberResetHandler()).status).toBe(503);
  });
  it("rejects redirecting credential responses and still obtains definitive original refusal", async () => {
    const h = setup((url) => {
      if (url !== urls.auth) return undefined;
      const response = reply(url, { message: redeem.password });
      Object.defineProperty(response, "redirected", { value: true });
      return response;
    });
    expect(await (await h.handler(request())).json()).toEqual(refused);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.auth),
    ).toHaveLength(1);
  });
});
describe("reset service exchange method and body boundaries", () => {
  it("rejects invalid Auth modes before fetching", async () => {
    const fetch = vi.fn(async (url: string) => reply(url, {}));
    const exchange = createHostedServiceExchange(
      config,
      { fetch, now: Date.now },
      new AbortController().signal,
    );
    const invalid: HostedServiceRequest[] = [
      {
        url: urls.auth,
        method: "PUT",
        response: { kind: "auth-administration" },
      },
      {
        url: urls.auth,
        method: "POST",
        body: "{}",
        contentType: "application/json",
        response: { kind: "auth-reset" },
      },
      { url: urls.auth, method: "PUT", response: { kind: "auth-reset" } },
      {
        url: urls.auth,
        method: "PUT",
        body: "{}",
        response: { kind: "auth-reset" },
      },
      {
        url: urls.auth,
        method: "PUT",
        body: "{}",
        contentType: "application/json",
        immutableUpload: true,
        response: { kind: "auth-reset" },
      },
      {
        url: urls.health,
        method: "GET",
        body: "{}",
        response: { kind: "auth-health" },
      },
      {
        url: urls.health,
        method: "GET",
        contentType: "application/json",
        response: { kind: "auth-health" },
      },
    ];
    for (const request of invalid)
      await expect(exchange.send(request)).rejects.toThrow("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });
});
