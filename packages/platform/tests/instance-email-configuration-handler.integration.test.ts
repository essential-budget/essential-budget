import { afterEach, expect, it, vi } from "vitest";
import { instanceEmailConfigurationIntent } from "@essential-budget/core/instance-email-configuration";
import {
  createInstanceEmailConfigurationHandler,
  unavailableInstanceEmailConfigurationHandler,
} from "../src/server/instance-email-configuration-handler.js";
import { createHostedServiceExchange } from "../src/server/hosted-service-exchange.js";
import {
  emailConfig as legacy,
  emailService as service,
  emailIdentity as identity,
  emailId as id,
  emailOrigin as origin,
  emailReply as reply,
} from "./instance-invitation-email-handler-fixture.js";
const configuration = {
  connectionId: legacy.connection.id,
  groupName: legacy.connection.name,
  appOrigin: legacy.appOrigin,
  provider: legacy.provider,
};
const body = {
  command: "instance-email.configure",
  requestId: id(20),
  expectedVersion: 0,
  configuration,
};
const intent = instanceEmailConfigurationIntent(body);
if (intent.command !== "instance-email.configure")
  throw new Error("Expected configure intent");
const committedAt = "2026-11-16T12:00:00.000Z";
const receipt = {
  ...intent,
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  version: 1,
  committedAt,
};
const absent = {
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  version: 0,
  source: "none",
  configuration: null,
  updatedAt: null,
};
const urls = {
  identity: origin + "/rest/v1/rpc/fn_instance_admission_identity",
  status: origin + "/rest/v1/rpc/fn_instance_email_configuration_status",
  read: origin + "/rest/v1/rpc/fn_instance_email_configuration_read",
  ready: origin + "/rest/v1/rpc/fn_secret_service_ready",
  set: origin + "/rest/v1/rpc/fn_instance_email_configuration_set",
};
function request(input: unknown = body, options: RequestInit = {}) {
  return new Request(origin + "/functions/v1/instance-email-configuration", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer synthetic.user.signature",
    },
    ...(options.method === undefined || options.method === "POST"
      ? { body: JSON.stringify(input) }
      : {}),
    ...options,
  });
}
function setup(
  override?: (
    url: string,
    init: RequestInit,
  ) => Response | undefined | Promise<Response | undefined>,
  input: unknown = { service },
) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const custom = await override?.(url, init);
    if (custom) return custom;
    if (url === urls.identity) return reply(url, identity);
    if (url === urls.status) return reply(url, absent);
    if (url === urls.ready) return reply(url, true);
    if (url === urls.set || url === urls.read) return reply(url, receipt);
    throw new Error("Unexpected synthetic configuration destination");
  });
  const handler = createInstanceEmailConfigurationHandler(input, {
    fetch,
    now: () => Date.parse(committedAt),
  });
  return { fetch, handler };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it("checks current authority and readiness before sending one transient configuration", async () => {
  const h = setup(),
    response = await h.handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(receipt);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
    urls.identity,
    urls.status,
    urls.ready,
    urls.set,
  ]);
  for (const [url, init] of h.fetch.mock.calls) {
    const headers = new Headers(init.headers);
    expect(init.redirect).toBe("error");
    expect(init.signal?.aborted).toBe(true);
    expect(headers.get("apikey")).toBe(
      [urls.identity, urls.status].includes(url)
        ? service.publishableKey
        : service.secretKey,
    );
    expect(headers.get("authorization")).toBe(
      [urls.identity, urls.status].includes(url)
        ? "Bearer synthetic.user.signature"
        : null,
    );
    if (url !== urls.set)
      expect(String(init.body)).not.toContain("re_synthetic");
  }
  expect(JSON.parse(String(h.fetch.mock.calls[3]![1].body))).toEqual({
    request: {
      authority: {
        actorId: identity.actorId,
        instanceId: identity.instanceId,
        sessionId: identity.sessionId,
      },
      request: body,
    },
  });
});
it("starts independent identity and administrator reads together", async () => {
  let finishIdentity: ((value: Response) => void) | undefined,
    finishStatus: ((value: Response) => void) | undefined;
  const h = setup((url) =>
    url === urls.identity
      ? new Promise((resolve) => {
          finishIdentity = resolve;
        })
      : url === urls.status
        ? new Promise((resolve) => {
            finishStatus = resolve;
          })
        : undefined,
  );
  const result = h.handler(request());
  await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(2));
  expect(finishIdentity).toBeTypeOf("function");
  expect(finishStatus).toBeTypeOf("function");
  finishStatus!(reply(urls.status, absent));
  finishIdentity!(reply(urls.identity, identity));
  expect((await result).status).toBe(200);
});
it("reads safe configured deployment metadata without a provider or database write", async () => {
  const h = setup(undefined, legacy),
    response = await h.handler(request({ command: "instance-email.status" }));
  expect(await response.json()).toEqual({
    ...absent,
    source: "deployment",
    configuration: intent.configuration,
  });
  expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
    urls.identity,
    urls.status,
  ]);
});
it("starts without optional deployment JSON and keeps saved disable authoritative", async () => {
  const none = setup();
  expect(
    await (
      await none.handler(request({ command: "instance-email.status" }))
    ).json(),
  ).toEqual(absent);
  const disabled = {
    ...absent,
    version: 2,
    source: "instance",
    updatedAt: committedAt,
  };
  const h = setup(
    (url) => (url === urls.status ? reply(url, disabled) : undefined),
    legacy,
  );
  expect(
    await (
      await h.handler(request({ command: "instance-email.status" }))
    ).json(),
  ).toEqual(disabled);
});
it("reads exact historical or absent originals without readiness checks or automatic writes", async () => {
  const h = setup();
  expect(
    await (
      await h.handler(request({ command: "instance-email.read", intent }))
    ).json(),
  ).toEqual(receipt);
  expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
    urls.identity,
    urls.read,
  ]);
  const missing = setup((url) =>
    url === urls.read ? reply(url, null) : undefined,
  );
  expect(
    await (
      await missing.handler(request({ command: "instance-email.read", intent }))
    ).json(),
  ).toBeNull();
  expect(missing.fetch).toHaveBeenCalledTimes(2);
});
it("allows SQL to decide an exact historical retry even after a later disable", async () => {
  const h = setup(
    (url) =>
      url === urls.status
        ? reply(url, {
            ...absent,
            version: 2,
            source: "instance",
            updatedAt: committedAt,
          })
        : undefined,
    legacy,
  );
  expect(await (await h.handler(request())).json()).toEqual(receipt);
  expect(h.fetch.mock.calls.filter(([url]) => url === urls.set)).toHaveLength(
    1,
  );
});
it("commits explicit disable with no retained credential fields", async () => {
  const disable = {
    command: "instance-email.disable",
    requestId: id(21),
    expectedVersion: 1,
  };
  const result = {
    ...disable,
    actorId: identity.actorId,
    instanceId: identity.instanceId,
    version: 2,
    configuration: null,
    committedAt,
  };
  const h = setup((url) => (url === urls.set ? reply(url, result) : undefined));
  expect(await (await h.handler(request(disable))).json()).toEqual(result);
  expect(
    h.fetch.mock.calls.map(([, init]) => String(init.body)).join(" "),
  ).not.toMatch(/re_synthetic|apiKey|password/);
});
it.each([false, null, "true", { ready: true }])(
  "refuses unready logging before credentials leave the handler (%#)",
  async (value) => {
    const h = setup((url) =>
      url === urls.ready ? reply(url, value) : undefined,
    );
    const response = await h.handler(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "capability_unavailable",
    });
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.identity,
      urls.status,
      urls.ready,
    ]);
    expect(
      h.fetch.mock.calls.map(([, init]) => String(init.body)).join(" "),
    ).not.toContain("re_synthetic");
  },
);
it.each([
  [urls.identity, 401, { code: "bad_jwt" }, "unauthenticated", 401],
  [urls.status, 403, { code: "42501", message: "EB_DENIED" }, "denied", 403],
  [urls.ready, 401, {}, "capability_unavailable", 503],
  [
    urls.set,
    403,
    { code: "42501", message: "EB_UNAUTHENTICATED" },
    "unauthenticated",
    401,
  ],
  [urls.set, 403, { code: "42501", message: "EB_DENIED" }, "denied", 403],
  [
    urls.set,
    400,
    { code: "P0001", message: "EB_VERSION_CONFLICT" },
    "version_conflict",
    409,
  ],
  [
    urls.set,
    400,
    { code: "22023", message: "EB_DUPLICATE_REQUEST_MISMATCH" },
    "duplicate_request_mismatch",
    409,
  ],
  [urls.set, 429, {}, "retry_later", 503],
] as const)(
  "keeps current refusals and conflicts distinct (%#)",
  async (url, status, value, code, http) => {
    const h = setup((target) =>
      target === url
        ? reply(
            target,
            { ...value, details: "synthetic-private-detail" },
            status,
          )
        : undefined,
    );
    const response = await h.handler(request());
    expect(response.status).toBe(http);
    const output = await response.text();
    expect(JSON.parse(output)).toMatchObject({ code });
    expect(output).not.toContain("synthetic-private");
    expect(
      h.fetch.mock.calls.filter(([target]) => target === urls.set),
    ).toHaveLength(url === urls.set ? 1 : 0);
  },
);
it.each([
  [urls.identity, { ...identity, sessionId: "bad" }],
  [urls.status, { ...absent, actorId: id(99) }],
  [urls.status, { ...absent, instanceId: id(99) }],
  [urls.status, { ...absent, apiKey: "re_private" }],
  [urls.set, { ...receipt, requestId: id(99) }],
  [urls.set, { ...receipt, configuration }],
  [urls.read, { ...receipt, instanceId: id(99) }],
] as const)(
  "rejects malformed or foreign trusted replies without exposing their fields (%#)",
  async (url, value) => {
    const h = setup((target) =>
      target === url ? reply(target, value) : undefined,
    );
    const response = await h.handler(
      request(
        url === urls.read ? { command: "instance-email.read", intent } : body,
      ),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    if ([urls.identity, urls.status].includes(url))
      expect(h.fetch).toHaveBeenCalledTimes(2);
  },
);
it("retains an unknown write outcome and inspects the original without redispatch", async () => {
  let writes = 0;
  const h = setup((url) => {
    if (url === urls.set) {
      writes++;
      throw new Error("synthetic lost response with private detail");
    }
    return undefined;
  });
  const first = await h.handler(request());
  expect(first.status).toBe(503);
  expect(await first.json()).toMatchObject({
    code: "transport_outcome_unknown",
  });
  const recovered = await h.handler(
    request({ command: "instance-email.read", intent }),
  );
  expect(await recovered.json()).toEqual(receipt);
  expect(writes).toBe(1);
});
it("accepts valid configured Unicode limits above 16 KiB without changing opaque credentials", async () => {
  const value = {
    ...body,
    configuration: {
      ...configuration,
      groupName: "界".repeat(120),
      appOrigin: "https://" + "a".repeat(1900) + ".example.invalid",
      provider: {
        provider: "smtp",
        sender: "sender@example.test",
        host: "mail.example.test",
        port: 465,
        security: "tls",
        username: "界".repeat(1024),
        password: "界".repeat(4096),
        timeoutMs: 10000,
      },
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  expect(bytes.byteLength).toBeGreaterThan(16384);
  expect(bytes.byteLength).toBeLessThan(32768);
  const publicIntent = instanceEmailConfigurationIntent(value);
  const h = setup((url) =>
    url === urls.set ? reply(url, { ...receipt, ...publicIntent }) : undefined,
  );
  const response = await h.handler(request(value));
  expect(response.status).toBe(200);
  expect(
    JSON.parse(String(h.fetch.mock.calls.at(-1)![1].body)).request.request,
  ).toEqual(value);
  const text = await response.text();
  expect(text).not.toMatch(/password|username/);
});
it("bounds secret-bearing service responses above the old 16 KiB ceiling and wipes decoded buffers", async () => {
  const captured: Uint8Array[] = [];
  const decode = TextDecoder.prototype.decode;
  vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
    this: InstanceType<typeof TextDecoder>,
    input,
    options,
  ) {
    if (input instanceof Uint8Array) captured.push(input);
    return decode.call(this, input, options);
  });
  const responseValue = { value: "界".repeat(7000) };
  const exchange = createHostedServiceExchange(
    service,
    { fetch: async (url) => reply(url, responseValue), now: () => 0 },
    new AbortController().signal,
  );
  expect(
    (
      await exchange.send({
        url: urls.ready,
        method: "POST",
        body: "{}",
        contentType: "application/json",
        response: { kind: "configuration-database" },
      })
    ).body,
  ).toEqual(responseValue);
  expect(captured.length).toBeGreaterThan(0);
  expect(captured.every((bytes) => bytes.every((value) => value === 0))).toBe(
    true,
  );
  const h = setup();
  expect((await h.handler(request())).status).toBe(200);
  expect(captured.every((bytes) => bytes.every((value) => value === 0))).toBe(
    true,
  );
});
it("wipes malformed response buffers and refuses redirected, oversized or malformed responses", async () => {
  const captured: Uint8Array[] = [];
  const decode = TextDecoder.prototype.decode;
  vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
    this: InstanceType<typeof TextDecoder>,
    input,
    options,
  ) {
    if (input instanceof Uint8Array) captured.push(input);
    return decode.call(this, input, options);
  });
  for (const kind of ["json", "redirect", "size"]) {
    const h = setup((url) => {
      if (url !== urls.set) return undefined;
      const response = new Response(
        kind === "json"
          ? "{"
          : kind === "size"
            ? "x".repeat(32769)
            : JSON.stringify(receipt),
        { headers: { "content-type": "application/json" } },
      );
      Object.defineProperty(response, "url", {
        value: kind === "redirect" ? "https://other.example.invalid" : url,
      });
      return response;
    });
    const response = await h.handler(request());
    expect(response.status).toBe(503);
    expect(captured.every((bytes) => bytes.every((value) => value === 0))).toBe(
      true,
    );
    expect(await response.json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    captured.length = 0;
  }
});
it.each([
  null,
  {},
  { ...body, actorId: id(99) },
  { command: "instance-email.status", configuration },
  { command: "instance-email.read", intent: body },
])(
  "rejects malformed or credential-bearing public read operations before effects (%#)",
  async (value) => {
    const h = setup(),
      response = await h.handler(request(value));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "invalid_input" });
    expect(h.fetch).not.toHaveBeenCalled();
  },
);
it("handles unavailable configuration, preflight, methods, authorization and malformed bodies without effects", async () => {
  const h = setup();
  expect(
    (await h.handler(request(undefined, { method: "OPTIONS" }))).status,
  ).toBe(204);
  expect((await h.handler(request(undefined, { method: "GET" }))).status).toBe(
    405,
  );
  for (const options of [
    { body: "{" },
    { body: " ".repeat(32769) },
    { body: new Uint8Array([0xff]) },
    {
      headers: {
        "content-type": "text/plain",
        authorization: "Bearer synthetic.user.signature",
      },
    },
  ])
    expect((await h.handler(request(undefined, options))).status).toBe(400);
  expect(
    (
      await h.handler(
        request(undefined, { headers: { "content-type": "application/json" } }),
      )
    ).status,
  ).toBe(401);
  expect(h.fetch).not.toHaveBeenCalled();
  expect(
    (
      await unavailableInstanceEmailConfigurationHandler(
        request(undefined, { method: "OPTIONS" }),
      )
    ).status,
  ).toBe(204);
  const unavailable =
    await unavailableInstanceEmailConfigurationHandler(request());
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({
    code: "capability_unavailable",
  });
});
it("bounds a silent prerequisite, aborts concurrent work and clears all timers", async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  const h = setup((url, init) => {
    if (url !== urls.identity && url !== urls.status) return undefined;
    signals.push(init.signal!);
    return new Promise<Response>(() => {});
  });
  const pending = h.handler(request());
  await vi.advanceTimersByTimeAsync(101);
  const response = await pending;
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(signals).toHaveLength(2);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  expect(h.fetch).toHaveBeenCalledTimes(2);
});
it("retires caller-aborted work before credentials are sent", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const h = setup((url) =>
    url === urls.ready ? new Promise<Response>(() => {}) : undefined,
  );
  const pending = h.handler(request(body, { signal: controller.signal }));
  await vi.advanceTimersByTimeAsync(1);
  controller.abort();
  expect((await pending).status).toBe(503);
  expect(h.fetch.mock.calls.some(([url]) => url === urls.set)).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  const preaborted = setup();
  expect(
    (await preaborted.handler(request(body, { signal: controller.signal })))
      .status,
  ).toBe(503);
  expect(preaborted.fetch).not.toHaveBeenCalled();
});
