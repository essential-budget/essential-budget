import { afterEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createInstanceOwnerRecoveryHandler,
  unavailableInstanceOwnerRecoveryHandler,
} from "../src/server/instance-owner-recovery-handler.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectReference = "a".repeat(20),
  managementToken = "sbp_fc_" + "m".repeat(48),
  secretKey = "sb_secret_" + "s".repeat(32);
const config = {
  projectReference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${projectReference}.supabase.co`;
const target = {
  userId: id(1),
  userVersion: 2,
  membershipVersion: 1,
  email: "owner@example.test",
};
const lookup = {
  command: "instance-owner-recovery.lookup",
  projectReference,
  managementToken,
  requestId: id(2),
  email: target.email,
};
const issue = {
  command: "instance-owner-recovery.issue",
  projectReference,
  managementToken,
  requestId: id(3),
  instanceId: id(4),
  target,
  tokenDigest: "ab".repeat(32),
};
const read = { ...issue, command: "instance-owner-recovery.read" };
const lookupResult = {
  command: lookup.command,
  projectReference,
  requestId: lookup.requestId,
  instanceId: id(4),
  email: target.email,
  status: "found",
  target,
};
const receipt = {
  command: issue.command,
  projectReference,
  instanceId: issue.instanceId,
  requestId: issue.requestId,
  resetId: id(5),
  target,
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
  scopeRevision: 1,
};
const urls = {
  project: `https://api.supabase.com/v1/projects/${projectReference}`,
  keys: `https://api.supabase.com/v1/projects/${projectReference}/api-keys?reveal=true`,
  lookup: origin + "/rest/v1/rpc/fn_instance_owner_recovery_lookup",
  issue: origin + "/rest/v1/rpc/fn_instance_owner_recovery_issue",
  read: origin + "/rest/v1/rpc/fn_instance_owner_recovery_read",
};
function reply(url: string, value: unknown, status = 200) {
  const response = Response.json(value, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(value: unknown = lookup, options: RequestInit = {}) {
  return new Request(origin + "/functions/v1/instance-owner-recovery", {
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
    control: { commit(): void },
  ) => Response | undefined | Promise<Response | undefined>,
) {
  let issued = false;
  const control = {
    commit() {
      issued = true;
    },
  };
  const fetch = vi.fn(
    async (url: string, init: RequestInit): Promise<Response> => {
      const custom = await override?.(url, init, control);
      if (custom) return custom;
      if (url === urls.project)
        return reply(url, {
          ref: projectReference,
          status: "ACTIVE_HEALTHY",
          name: "private provider metadata",
        });
      if (url === urls.keys)
        return reply(url, [
          { type: "publishable", api_key: config.publishableKey },
          { type: "secret", api_key: secretKey },
        ]);
      if (url === urls.lookup) return reply(url, lookupResult);
      if (url === urls.issue) {
        control.commit();
        return reply(url, receipt);
      }
      if (url === urls.read) return reply(url, issued ? receipt : null);
      throw new Error("Unexpected synthetic destination");
    },
  );
  const effects = { fetch, now: () => 0 };
  return {
    fetch,
    handler: createInstanceOwnerRecoveryHandler(config, effects),
    replace: () => createInstanceOwnerRecoveryHandler(config, effects),
  };
}
afterEach(() => vi.useRealTimers());

describe("protected Management owner recovery handler", () => {
  it("proves current project and revealed key before a structured lookup", async () => {
    const h = setup();
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(lookupResult);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.project,
      urls.keys,
      urls.lookup,
    ]);
    for (const [url, init] of h.fetch.mock.calls) {
      const headers = new Headers(init.headers);
      expect(init.redirect).toBe("error");
      if (url === urls.project || url === urls.keys) {
        expect(init.method).toBe("GET");
        expect(headers.get("Authorization")).toBe(`Bearer ${managementToken}`);
        expect(init.body).toBeUndefined();
        expect(headers.has("apikey")).toBe(false);
        expect(init.credentials).toBe("omit");
        expect(init.referrerPolicy).toBe("no-referrer");
      } else {
        expect(init.method).toBe("POST");
        expect(headers.get("apikey")).toBe(secretKey);
        expect(headers.has("Authorization")).toBe(false);
        expect(JSON.parse(String(init.body))).toEqual({
          request: {
            command: lookup.command,
            projectReference,
            requestId: lookup.requestId,
            email: lookup.email,
          },
        });
        expect(String(init.body)).not.toContain(managementToken);
      }
    }
  });
  it("issues only once using the fetched key and a credential-free exact intent", async () => {
    const h = setup();
    expect(await (await h.handler(request(issue))).json()).toEqual(receipt);
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.project,
      urls.keys,
      urls.issue,
    ]);
    const rpc = h.fetch.mock.calls[2];
    expect(String(rpc?.[1].body)).not.toContain(managementToken);
    expect(JSON.parse(String(rpc?.[1].body))).toEqual({
      request: {
        command: issue.command,
        projectReference,
        requestId: issue.requestId,
        instanceId: issue.instanceId,
        target,
        tokenDigest: issue.tokenDigest,
      },
    });
  });
  it("reads absence without issuing a grant or calling Auth", async () => {
    const h = setup();
    expect(await (await h.handler(request(read))).json()).toBeNull();
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.project,
      urls.keys,
      urls.read,
    ]);
  });
  it("recovers a lost committed issuance only through the exact original with a freshly supplied token", async () => {
    const h = setup((url, _init, control) => {
      if (url === urls.issue) {
        control.commit();
        throw new Error("Synthetic lost committed response");
      }
      return undefined;
    });
    expect(await (await h.handler(request(issue))).json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(
      await (
        await h.replace()(
          request({ ...read, managementToken: "fresh-management-token" }),
        )
      ).json(),
    ).toEqual(receipt);
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.project,
      urls.keys,
      urls.issue,
      urls.project,
      urls.keys,
      urls.read,
    ]);
    expect(
      new Headers(h.fetch.mock.calls[3]?.[1].headers).get("Authorization"),
    ).toBe("Bearer fresh-management-token");
  });
  it("fetches proof again for repeated reads instead of caching a prior authority", async () => {
    let rejected = false;
    const h = setup((url) =>
      rejected && url === urls.keys
        ? reply(url, { message: managementToken }, 403)
        : undefined,
    );
    expect((await h.handler(request(read))).status).toBe(200);
    rejected = true;
    const response = await h.handler(request(read));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "denied" });
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.read),
    ).toHaveLength(1);
  });
  it.each([
    [urls.project, 401, "denied"],
    [urls.project, 403, "denied"],
    [urls.project, 429, "retry_later"],
    [urls.project, 503, "retry_later"],
    [urls.project, 404, "capability_unavailable"],
    [urls.keys, 403, "denied"],
    [urls.keys, 500, "retry_later"],
  ] as const)(
    "refuses a provider status %# without exposing its body or dispatching SQL",
    async (url, status, code) => {
      const h = setup((value) =>
        value === url
          ? reply(value, { message: managementToken, key: secretKey }, status)
          : undefined,
      );
      const response = await h.handler(request(issue));
      const body = await response.json();
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain(managementToken);
      expect(JSON.stringify(body)).not.toContain(secretKey);
      expect(h.fetch.mock.calls.some(([url]) => url.startsWith(origin))).toBe(
        false,
      );
    },
  );
  it.each([
    [
      urls.project,
      { ref: "b".repeat(20), status: "ACTIVE_HEALTHY" },
      "capability_unavailable",
    ],
    [
      urls.project,
      { id: projectReference, status: "ACTIVE_HEALTHY" },
      "capability_unavailable",
    ],
    [
      urls.project,
      { ref: projectReference, status: "PAUSED" },
      "capability_unavailable",
    ],
    [urls.keys, [{ type: "secret", api_key: "masked" }], "denied"],
    [urls.keys, [{ type: "publishable", api_key: secretKey }], "denied"],
    [
      urls.keys,
      { type: "secret", api_key: secretKey },
      "capability_unavailable",
    ],
  ] as const)(
    "rejects missing or invalid current authority %#",
    async (url, body, code) => {
      const h = setup((value) =>
        value === url ? reply(value, body) : undefined,
      );
      expect(await (await h.handler(request(issue))).json()).toMatchObject({
        code,
      });
      expect(h.fetch.mock.calls.some(([url]) => url.startsWith(origin))).toBe(
        false,
      );
    },
  );
  it.each(["redirect flag", "different URL", "HTTP redirect", "content type"])(
    "refuses provider %s and cancels its unread body",
    async (kind) => {
      const cancel = vi.fn();
      const h = setup((url) => {
        if (url !== urls.project) return undefined;
        const response = new Response(new ReadableStream({ cancel }), {
          status: kind === "HTTP redirect" ? 302 : 200,
          headers: {
            "Content-Type":
              kind === "content type" ? "text/plain" : "application/json",
          },
        });
        Object.defineProperty(response, "url", {
          value: kind === "different URL" ? "https://other.invalid" : url,
        });
        if (kind === "redirect flag")
          Object.defineProperty(response, "redirected", { value: true });
        return response;
      });
      expect(await (await h.handler(request(issue))).json()).toMatchObject({
        code: "capability_unavailable",
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each([
    "oversized header",
    "oversized stream",
    "invalid JSON",
    "invalid UTF-8",
  ])("bounds provider %s before SQL", async (kind) => {
    const h = setup((url) => {
      if (url !== urls.keys) return undefined;
      const response = new Response(
        kind === "invalid UTF-8"
          ? new Uint8Array([255])
          : kind === "oversized stream"
            ? "x".repeat(65537)
            : "invalid",
        {
          headers: {
            "Content-Type": "application/json",
            ...(kind === "oversized header"
              ? { "Content-Length": "65537" }
              : {}),
          },
        },
      );
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    expect(await (await h.handler(request(issue))).json()).toMatchObject({
      code: "retry_later",
    });
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    null,
    {},
    { ...issue, projectReference: "b".repeat(20) },
    { ...issue, managementToken: "token\r\nInjected: yes" },
    { ...issue, secretKey },
    { ...issue, password: "private" },
  ])(
    "rejects hostile input %# before any credential dispatch",
    async (value) => {
      const h = setup();
      expect((await h.handler(request(value))).status).toBe(400);
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it("bounds incoming JSON and handles method, preflight and unavailable configuration", async () => {
    const h = setup();
    for (const options of [
      { body: "x".repeat(16385) },
      { body: "invalid" },
      { headers: { "Content-Type": "text/plain" } },
    ])
      expect((await h.handler(request(issue, options))).status).toBe(400);
    expect(
      (
        await h.handler(
          new Request(origin + "/functions/v1/instance-owner-recovery", {
            method: "GET",
          }),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await h.handler(
          new Request(origin + "/functions/v1/instance-owner-recovery", {
            method: "OPTIONS",
          }),
        )
      ).status,
    ).toBe(204);
    expect(h.fetch).not.toHaveBeenCalled();
    expect((await unavailableInstanceOwnerRecoveryHandler()).status).toBe(503);
    expect(() =>
      createInstanceOwnerRecoveryHandler(
        { ...config, secretKey },
        { fetch: h.fetch, now: () => 0 },
      ),
    ).toThrowError("invalid_input");
  });
  it.each([lookup, issue, read])(
    "keeps malformed database replies operation-specific %#",
    async (input) => {
      const h = setup((url) =>
        url.startsWith(origin)
          ? reply(url, {
              ...receipt,
              requestId: id(99),
              private: managementToken,
            })
          : undefined,
      );
      const body = await (await h.handler(request(input))).json();
      expect(body).toMatchObject({
        code: input === issue ? "transport_outcome_unknown" : "retry_later",
      });
      expect(JSON.stringify(body)).not.toContain(managementToken);
    },
  );
  it.each([
    [
      issue,
      409,
      { code: "P0001", message: "EB_VERSION_CONFLICT" },
      "version_conflict",
    ],
    [issue, 403, { code: "42501", message: "EB_DENIED" }, "denied"],
    [issue, 500, { message: secretKey }, "transport_outcome_unknown"],
    [read, 500, { message: secretKey }, "retry_later"],
  ] as const)(
    "sanitizes database refusal or uncertainty %#",
    async (input, status, value, code) => {
      const h = setup((url) =>
        url.startsWith(origin) ? reply(url, value, status) : undefined,
      );
      const body = await (await h.handler(request(input))).json();
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain(secretKey);
    },
  );
  it("does not treat an application Authorization header as Management proof", async () => {
    const h = setup((url) =>
      url === urls.project
        ? reply(url, { message: "private" }, 401)
        : undefined,
    );
    const response = await h.handler(
      request(issue, {
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer synthetic-app-session",
        },
      }),
    );
    expect(response.status).toBe(403);
    expect(h.fetch).toHaveBeenCalledOnce();
    expect(
      new Headers(h.fetch.mock.calls[0]?.[1].headers).get("Authorization"),
    ).toBe(`Bearer ${managementToken}`);
  });
  it("cancels before dispatch and retires uncooperative late provider responses", async () => {
    const before = new AbortController();
    before.abort();
    const first = setup();
    expect(
      await (
        await first.handler(request(issue, { signal: before.signal }))
      ).json(),
    ).toMatchObject({ code: "cancelled" });
    expect(first.fetch).not.toHaveBeenCalled();
    let release: (value: Response) => void = () => {
      throw new Error("Missing synthetic pending response");
    };
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const parent = new AbortController();
    const h = setup((url) => (url === urls.project ? pending : undefined));
    const operation = h.handler(request(issue, { signal: parent.signal }));
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledOnce());
    parent.abort();
    expect(await (await operation).json()).toMatchObject({ code: "cancelled" });
    const cancel = vi.fn();
    const late = new Response(new ReadableStream({ cancel }));
    Object.defineProperty(late, "url", { value: urls.project });
    release(late);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(h.fetch).toHaveBeenCalledOnce();
  });
  it("bounds an uncooperative provider to the overall deadline and clears timers", async () => {
    vi.useFakeTimers();
    const h = setup(() => new Promise<Response>(() => {}));
    const pending = h.handler(request(issue));
    await vi.advanceTimersByTimeAsync(10001);
    expect(await (await pending).json()).toMatchObject({ code: "cancelled" });
    expect(vi.getTimerCount()).toBe(0);
    expect(h.fetch).toHaveBeenCalledOnce();
  });
  it.each([issue, read])(
    "preserves cancellation uncertainty only for issuance %#",
    async (input) => {
      const parent = new AbortController();
      const h = setup((url) => {
        if (url.startsWith(origin)) {
          parent.abort();
          return new Promise<Response>(() => {});
        }
        return undefined;
      });
      expect(
        await (
          await h.handler(request(input, { signal: parent.signal }))
        ).json(),
      ).toMatchObject({
        code: input === issue ? "transport_outcome_unknown" : "cancelled",
      });
      expect(h.fetch).toHaveBeenCalledTimes(3);
    },
  );
  it("sanitizes raw and forged effect exceptions", async () => {
    for (const error of [
      new Error(managementToken),
      Object.assign(new DomainError("denied"), { code: secretKey }),
    ]) {
      const h = setup(() => {
        throw error;
      });
      const response = await h.handler(request(issue));
      const text = await response.text();
      expect(response.status).toBe(503);
      expect(text).not.toContain(managementToken);
      expect(text).not.toContain(secretKey);
    }
  });
});
