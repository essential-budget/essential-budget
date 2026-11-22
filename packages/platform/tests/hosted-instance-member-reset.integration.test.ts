import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createHostedInstanceMemberReset } from "../src/hosted-instance-member-reset.js";
import { createInstanceMemberResetHandler } from "../src/server/instance-member-reset-handler.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const connection = {
  id: id(1),
  projectReference: "a".repeat(20),
  name: "Synthetic group",
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = `https://${connection.projectReference}.supabase.co`,
  endpoint = origin + "/functions/v1/instance-member-reset";
const redeem = {
  command: "instance-member-reset.redeem",
  resetId: id(2),
  requestId: id(3),
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const recover = {
  command: "instance-member-reset.recover",
  resetId: id(2),
  requestId: id(3),
  token: redeem.token,
};
const absent = {
  command: "instance-member-reset.result",
  resetId: id(2),
  requestId: id(3),
  instanceId: id(4),
  state: "absent",
};
const attempting = {
  ...absent,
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
function bindUrl(response: Response, url = endpoint) {
  Object.defineProperty(response, "url", { value: url, configurable: true });
  return response;
}
function reply(body: unknown = committed, status = 200) {
  return bindUrl(
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } }),
  );
}
function setup() {
  const lifetime = new AbortController(),
    caller = new AbortController(),
    fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => reply(),
    ),
    dispatched = vi.fn();
  const input = {
    connection: { ...connection },
    lifetime: lifetime.signal,
    fetch,
  };
  const transport = createHostedInstanceMemberReset(input);
  const options = {
    signal: caller.signal,
    instanceId: id(4),
    dispatched,
  };
  return { input, lifetime, caller, fetch, transport, options, dispatched };
}
afterEach(() => vi.restoreAllMocks());

describe("pre-session selected-project member reset transport", () => {
  it("sends one transient request with only a publishable key and returns a frozen original", async () => {
    const h = setup();
    const result = await h.transport.redeem(redeem, h.options);
    expect(result).toEqual(committed);
    expect(Object.isFrozen(result)).toBe(true);
    expect(h.dispatched).toHaveBeenCalledOnce();
    expect(h.fetch).toHaveBeenCalledOnce();
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    expect(init.headers).toEqual({
      apikey: connection.publishableKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual(redeem);
    expect(init.signal?.aborted).toBe(true);
    expect(JSON.stringify(result)).not.toContain(redeem.token);
    expect(JSON.stringify(result)).not.toContain(redeem.password);
  });
  it("captures connection, effects, original input and known instance before callbacks can replace them", async () => {
    const h = setup(),
      request = { ...redeem };
    h.input.connection.projectReference = "b".repeat(20);
    h.input.fetch = vi.fn();
    h.dispatched.mockImplementation(() => {
      request.password = "changed after validation";
      request.requestId = id(9);
      h.options.instanceId = id(9);
    });
    expect(await h.transport.redeem(request, h.options)).toEqual(committed);
    expect(h.fetch.mock.calls[0]![0]).toBe(endpoint);
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(redeem);
  });
  it.each([absent, attempting, committed, refused])(
    "reads the original state without a dispatch callback or password: $state",
    async (outcome) => {
      const h = setup();
      h.fetch.mockResolvedValue(reply(outcome));
      expect(await h.transport.recover(recover, h.options)).toEqual(outcome);
      expect(h.dispatched).not.toHaveBeenCalled();
      expect(h.fetch).toHaveBeenCalledOnce();
      expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(
        recover,
      );
    },
  );
  it("accepts a first correlated instance when it has not been observed yet", async () => {
    const h = setup();
    expect(
      await h.transport.redeem(redeem, {
        signal: h.caller.signal,
        dispatched: h.dispatched,
      }),
    ).toEqual(committed);
  });
  it.each([
    null,
    {},
    { ...redeem, password: "" },
    { ...redeem, tokenDigest: "cd".repeat(32) },
    { ...redeem, password: redeem.token },
    recover,
  ])("refuses invalid redemption before dispatch: %j", async (value) => {
    const h = setup();
    await expect(h.transport.redeem(value, h.options)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each([
    redeem,
    { ...recover, token: "bad" },
    { ...recover, tokenDigest: "cd".repeat(32) },
  ])("refuses password or digest authority in recovery: %j", async (value) => {
    const h = setup();
    await expect(h.transport.recover(value, h.options)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("validates connection and known instance before any effect", async () => {
    const h = setup();
    expect(() =>
      createHostedInstanceMemberReset({
        ...h.input,
        connection: { ...connection, publishableKey: "sb_secret_private" },
      }),
    ).toThrow();
    await expect(
      h.transport.redeem(redeem, { ...h.options, instanceId: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each(["redeem", "recover"] as const)(
    "cancels %s before effects and retires a closed lifetime",
    async (kind) => {
      const h = setup();
      h.caller.abort("private reason");
      await expect(
        h.transport[kind](kind === "redeem" ? redeem : recover, h.options),
      ).rejects.toMatchObject({ code: "cancelled" });
      h.lifetime.abort();
      await expect(
        h.transport[kind](kind === "redeem" ? redeem : recover, {
          ...h.options,
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(h.fetch).not.toHaveBeenCalled();
      expect(h.dispatched).not.toHaveBeenCalled();
    },
  );
  it("lets a dispatch observer retire the operation before sending and sanitizes callback errors", async () => {
    const h = setup();
    h.dispatched.mockImplementation(() => h.caller.abort());
    await expect(h.transport.redeem(redeem, h.options)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.fetch).not.toHaveBeenCalled();
    const next = setup();
    next.dispatched.mockImplementation(() => {
      throw new Error(redeem.password);
    });
    await expect(next.transport.redeem(redeem, next.options)).rejects.toEqual(
      platformError("retry_later", redeem.requestId),
    );
    expect(next.fetch).not.toHaveBeenCalled();
  });
  it.each(["redeem", "recover"] as const)(
    "bounds %s with its own deadline and never retries",
    async (kind) => {
      const h = setup(),
        deadline = new AbortController();
      const timeout = vi
        .spyOn(AbortSignal, "timeout")
        .mockReturnValue(deadline.signal);
      h.fetch.mockReturnValue(new Promise(() => {}));
      const pending = h.transport[kind](
        kind === "redeem" ? redeem : recover,
        h.options,
      );
      deadline.abort(new DOMException("private timeout", "TimeoutError"));
      await expect(pending).rejects.toEqual(
        platformError(
          kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
          redeem.requestId,
        ),
      );
      expect(timeout).toHaveBeenCalledWith(kind === "redeem" ? 30000 : 10000);
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each(["redeem", "recover"] as const)(
    "interrupts uncooperative %s effects and cancels late response bodies",
    async (kind) => {
      const h = setup(),
        late = reply(),
        cancel = vi.spyOn(late.body!, "cancel");
      h.fetch.mockImplementation(async () => {
        h.lifetime.abort(new Error(redeem.password));
        return late;
      });
      const pending = h.transport[kind](
        kind === "redeem" ? redeem : recover,
        h.options,
      );
      await expect(pending).rejects.toEqual(
        platformError(
          kind === "redeem" ? "transport_outcome_unknown" : "cancelled",
          redeem.requestId,
        ),
      );
      expect(cancel).toHaveBeenCalledOnce();
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each([
    { ...committed, resetId: id(9) },
    { ...committed, requestId: id(9) },
    { ...committed, instanceId: id(9) },
    { ...committed, password: "private" },
    { ...committed, committedAt: "2026-11-16T11:59:00.000Z" },
    null,
  ])(
    "refuses malformed or unrelated original outcomes: %j",
    async (outcome) => {
      for (const kind of ["redeem", "recover"] as const) {
        const h = setup();
        h.fetch.mockResolvedValue(reply(outcome));
        await expect(
          h.transport[kind](kind === "redeem" ? redeem : recover, h.options),
        ).rejects.toEqual(
          platformError(
            kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
            redeem.requestId,
          ),
        );
        expect(h.fetch).toHaveBeenCalledOnce();
      }
    },
  );
  it("does not accept an absent redemption response as completion", async () => {
    const h = setup();
    h.fetch.mockResolvedValue(reply(absent));
    await expect(h.transport.redeem(redeem, h.options)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
  });
  it.each([
    "redirect",
    "origin",
    "cache",
    "type",
    "status",
    "json",
    "utf8",
    "oversize",
  ])(
    "refuses the %s response boundary without copying its diagnostics",
    async (mode) => {
      for (const kind of ["redeem", "recover"] as const) {
        const h = setup();
        let response = reply();
        if (mode === "redirect")
          Object.defineProperty(response, "redirected", { value: true });
        if (mode === "origin")
          bindUrl(response, "https://foreign.example.test");
        if (mode === "cache") response.headers.delete("cache-control");
        if (mode === "type") response.headers.set("content-type", "text/html");
        if (mode === "status") response = reply(committed, 302);
        if (["json", "utf8", "oversize"].includes(mode))
          response = bindUrl(
            new Response(
              mode === "utf8"
                ? new Uint8Array([255])
                : mode === "json"
                  ? "{private"
                  : "x".repeat(16385),
              {
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": "no-store",
                },
              },
            ),
          );
        h.fetch.mockResolvedValue(response);
        await expect(
          h.transport[kind](kind === "redeem" ? redeem : recover, h.options),
        ).rejects.toEqual(
          platformError(
            kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
            redeem.requestId,
          ),
        );
        expect(h.fetch).toHaveBeenCalledOnce();
      }
    },
  );
  it("returns only validated correlated error codes and drops raw provider failures", async () => {
    for (const kind of ["redeem", "recover"] as const) {
      const h = setup(),
        request = kind === "redeem" ? redeem : recover;
      h.fetch.mockResolvedValueOnce(
        reply(platformError("capability_unavailable"), 503),
      );
      await expect(h.transport[kind](request, h.options)).rejects.toEqual(
        platformError("capability_unavailable", redeem.requestId),
      );
      for (const body of [
        platformError("denied", id(9)),
        { ...platformError("denied"), message: redeem.password },
        { message: redeem.password },
      ]) {
        h.fetch.mockResolvedValueOnce(reply(body, 403));
        await expect(h.transport[kind](request, h.options)).rejects.toEqual(
          platformError(
            kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
            redeem.requestId,
          ),
        );
      }
    }
  });
});

describe("browser transport through the protected reset handler", () => {
  it("recovers a lost committed response using only an original read and never repeats Auth", async () => {
    let state: unknown = absent;
    const serviceFetch = vi.fn(async (url: string, init: RequestInit) => {
      let body: unknown;
      if (url.endsWith("_read")) body = state;
      else if (url.endsWith("/health")) body = { version: "v2.198.0-rc.42" };
      else if (url.endsWith("_reserve")) {
        state = attempting;
        body = {
          protocolVersion: 1,
          dispatch: true,
          targetUserId: id(5),
          attemptToken: id(6),
          outcome: state,
        };
      } else if (url.endsWith("_refuse")) body = state;
      else {
        expect(url).toBe(origin + "/auth/v1/admin/users/" + id(5));
        expect(init.method).toBe("PUT");
        expect(JSON.parse(String(init.body))).toMatchObject({
          password: redeem.password,
        });
        state = committed;
        body = { private: "Auth user response" };
      }
      return bindUrl(reply(body), url);
    });
    const handler = createInstanceMemberResetHandler(
      {
        projectReference: connection.projectReference,
        publishableKey: connection.publishableKey,
        secretKey: "sb_secret_" + "s".repeat(32),
      },
      { fetch: serviceFetch, now: Date.now },
    );
    const h = setup();
    let lose = true;
    h.fetch.mockImplementation(async (url, init) => {
      const response = await handler(new Request(url, init));
      if (lose) {
        lose = false;
        throw new Error("lost response");
      }
      return bindUrl(response);
    });
    await expect(h.transport.redeem(redeem, h.options)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(await h.transport.recover(recover, h.options)).toEqual(committed);
    expect(
      serviceFetch.mock.calls.filter(([url]) => url.includes("/admin/users/")),
    ).toHaveLength(1);
    expect(serviceFetch.mock.calls.at(-1)?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_instance_member_reset_read",
    );
    expect(h.dispatched).toHaveBeenCalledOnce();
    expect(JSON.parse(String(h.fetch.mock.calls[1]![1].body))).toEqual(recover);
  });
});
