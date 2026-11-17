import { instanceEmailConfigurationIntent } from "@essential-budget/core/instance-email-configuration";
import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createHostedInstanceEmailConfiguration } from "../src/hosted-instance-email-configuration.js";
import {
  accessToken,
  connection,
  origin,
  sessionId,
  userId,
  other,
  reply,
} from "./instance-admission-browser-fixture.js";
import {
  context,
  request,
  intent,
  receipt,
  disable,
  status,
} from "./instance-email-configuration-browser-fixture.js";
import { deferred } from "./instance-invitation-email-browser-fixture.js";
const endpoint = origin + "/functions/v1/instance-email-configuration",
  readEndpoint = endpoint;
function setup() {
  const parent = new AbortController(),
    caller = new AbortController(),
    dispatched = vi.fn();
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url) => reply(receipt(), 200, url),
  );
  const credentials = vi.fn(async () => ({
    userId,
    accessToken: accessToken(),
  }));
  const input = {
    connection: { ...connection },
    context: { ...context },
    sessionId,
    lifetime: parent.signal,
    credentials,
    fetch,
  };
  const transport = createHostedInstanceEmailConfiguration(input);
  return {
    input,
    parent,
    caller,
    dispatched,
    fetch,
    credentials,
    transport,
    write: (value: unknown = request) =>
      transport.write(value, { signal: caller.signal, dispatched }),
    read: (value: unknown = intent) =>
      transport.read(value, { signal: caller.signal }),
  };
}
afterEach(() => vi.useRealTimers());
describe("current administrator email configuration transport", () => {
  it("sends one explicit transient request to the selected endpoint", async () => {
    const h = setup(),
      result = await h.write({
        ...request,
        configuration: {
          ...request.configuration,
          groupName: " Synthetic group ",
        },
      });
    expect(result).toEqual(receipt());
    expect(Object.isFrozen(result)).toBe(true);
    expect(h.fetch).toHaveBeenCalledOnce();
    expect(h.dispatched).toHaveBeenCalledOnce();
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
      Authorization: `Bearer ${accessToken()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual(request);
    expect(init.signal?.aborted).toBe(true);
  });
  it("checks an original using only the authenticated endpoint and public intent", async () => {
    const h = setup();
    expect(await h.read()).toEqual(receipt());
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(readEndpoint);
    expect(JSON.parse(String(init.body))).toEqual({
      command: "instance-email.read",
      intent,
    });
    expect(init.body).not.toContain(request.configuration.provider.apiKey);
    expect(h.dispatched).not.toHaveBeenCalled();
    h.fetch.mockImplementation(async (url) => reply(null, 200, url));
    expect(await h.read()).toBeNull();
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      readEndpoint,
      readEndpoint,
    ]);
  });
  it("writes explicit disable with an exact public receipt", async () => {
    const h = setup();
    h.fetch.mockImplementation(async (url) =>
      reply(receipt(disable), 200, url),
    );
    expect(await h.write(disable)).toEqual(receipt(disable));
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(disable);
  });
  it("reads current configuration separately from any historical receipt", async () => {
    const h = setup();
    h.fetch.mockImplementation(async (url) => reply(status(), 200, url));
    const result = await h.transport.status({ signal: h.caller.signal });
    expect(result).toEqual(status());
    expect(Object.isFrozen(result)).toBe(true);
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual({
      command: "instance-email.status",
    });
    expect(h.dispatched).not.toHaveBeenCalled();
    for (const value of [
      { ...status(), actorId: other },
      { ...status(), instanceId: other },
      { ...status(), apiKey: "re_private" },
      receipt(),
    ]) {
      h.fetch.mockImplementation(async (url) => reply(value, 200, url));
      await expect(
        h.transport.status({ signal: h.caller.signal }),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
  });
  it("captures owners and caller dispatch callback before credentials settle", async () => {
    const h = setup(),
      pendingCredential = deferred<{ userId: string; accessToken: string }>();
    h.credentials.mockReturnValue(pendingCredential.promise);
    const original = vi.fn(),
      replacement = vi.fn(),
      options = { signal: h.caller.signal, dispatched: original };
    const pending = h.transport.write(request, options);
    options.dispatched = replacement;
    h.input.connection.projectReference = "b".repeat(20);
    h.input.context.userId = other;
    h.input.sessionId = other;
    h.input.fetch = vi.fn();
    h.input.credentials = vi.fn();
    pendingCredential.resolve({ userId, accessToken: accessToken() });
    await pending;
    expect(original).toHaveBeenCalledOnce();
    expect(replacement).not.toHaveBeenCalled();
    expect(h.fetch.mock.calls[0]?.[0]).toBe(endpoint);
  });
  it.each([
    null,
    {},
    { ...request, token: "bad" },
    { ...request, actorId: userId },
    { ...request, provider: "smtp" },
  ])("rejects invalid send input before effects %#", async (value) => {
    const h = setup();
    await expect(h.write(value)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.credentials).not.toHaveBeenCalled();
  });
  it("refuses credential-bearing recovery and invalid construction scope", async () => {
    const h = setup();
    await expect(h.read(request)).rejects.toMatchObject({
      code: "invalid_input",
    });
    for (const input of [
      { ...h.input, sessionId: "bad" },
      { ...h.input, context: { ...context, connectionId: other } },
      { ...h.input, connection: { ...connection, projectReference: "bad" } },
    ])
      expect(() => createHostedInstanceEmailConfiguration(input)).toThrow();
  });
  it.each([
    { sub: other },
    { session_id: other },
    { iss: "https://other.example/auth/v1" },
    { role: "service_role" },
    { aud: "other" },
  ])("rejects changed Auth identity %#", async (claims) => {
    const h = setup();
    h.credentials.mockResolvedValue({
      userId,
      accessToken: accessToken(claims),
    });
    await expect(h.write()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("refuses another credential owner or malformed bearer", async () => {
    const h = setup();
    h.credentials.mockResolvedValue({
      userId: other,
      accessToken: accessToken(),
    });
    await expect(h.read()).rejects.toMatchObject({ code: "unauthenticated" });
    h.credentials.mockResolvedValue({
      userId,
      accessToken: "private malformed bearer",
    });
    await expect(h.write()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each(["parent", "caller"] as const)(
    "does not acquire credentials after %s cancellation",
    async (source) => {
      const h = setup();
      h[source].abort();
      await expect(h.write()).rejects.toMatchObject({ code: "cancelled" });
      expect(h.credentials).not.toHaveBeenCalled();
    },
  );
  it("does not dispatch when the observer cancels or fails", async () => {
    const h = setup();
    h.dispatched.mockImplementation(() => h.caller.abort());
    await expect(h.write()).rejects.toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
    const other = setup();
    other.dispatched.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    await expect(other.write()).rejects.toMatchObject({ code: "retry_later" });
    expect(other.fetch).not.toHaveBeenCalled();
  });
  it.each(["write", "read"] as const)(
    "bounds %s credentials and in-flight waits",
    async (kind) => {
      vi.useFakeTimers();
      const h = setup();
      h.credentials.mockReturnValue(new Promise(() => {}));
      const first = expect(h[kind]()).rejects.toMatchObject({
        code: "retry_later",
      });
      await vi.advanceTimersByTimeAsync(kind === "write" ? 40_000 : 10_000);
      await first;
      expect(h.fetch).not.toHaveBeenCalled();
      h.credentials.mockResolvedValue({ userId, accessToken: accessToken() });
      h.fetch.mockReturnValue(new Promise(() => {}));
      const second = expect(h[kind]()).rejects.toMatchObject({
        code: kind === "write" ? "transport_outcome_unknown" : "retry_later",
      });
      await vi.advanceTimersByTimeAsync(kind === "write" ? 40_000 : 10_000);
      await second;
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("cancels late response bodies after an interrupted dispatched request", async () => {
    const h = setup(),
      late = deferred<Response>();
    h.fetch.mockReturnValue(late.promise);
    const pending = h.write();
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledOnce());
    h.parent.abort();
    await expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const response = reply(receipt(), 200, endpoint),
      cancel = vi.spyOn(response.body!, "cancel");
    late.resolve(response);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });
  it.each([
    "foreign-origin",
    "redirected",
    "wrong-content",
    "cacheable",
    "too-large",
    "malformed",
    "foreign-receipt",
    "null",
    "private-receipt",
  ])("keeps unconfirmed send replies uncertain: %s", async (kind) => {
    const h = setup();
    let response = reply(
      kind === "foreign-receipt"
        ? { ...receipt(), actorId: other }
        : kind === "null"
          ? null
          : kind === "private-receipt"
            ? { ...receipt(), attemptToken: other }
            : receipt(),
      200,
      kind === "foreign-origin" ? "https://other.example/" : endpoint,
    );
    if (kind === "redirected")
      Object.defineProperty(response, "redirected", { value: true });
    if (kind === "wrong-content")
      response.headers.set("content-type", "text/html");
    if (kind === "cacheable") response.headers.delete("cache-control");
    if (kind === "too-large" || kind === "malformed") {
      response = new Response(kind === "too-large" ? "x".repeat(16385) : "{", {
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
        },
      });
      Object.defineProperty(response, "url", { value: endpoint });
    }
    h.fetch.mockResolvedValue(response);
    await expect(h.write()).rejects.toEqual(
      platformError("transport_outcome_unknown", request.requestId),
    );
    expect(h.fetch).toHaveBeenCalledOnce();
  });
  it("preserves safe correlated endpoint errors and discards diagnostics", async () => {
    const h = setup();
    h.fetch.mockResolvedValue(
      reply(
        platformError("capability_unavailable", request.requestId),
        503,
        endpoint,
      ),
    );
    await expect(h.write()).rejects.toEqual(
      platformError("capability_unavailable", request.requestId),
    );
    h.fetch.mockResolvedValue(
      reply(platformError("denied", other), 403, endpoint),
    );
    await expect(h.write()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    h.fetch.mockRejectedValue(new Error("private configuration diagnostic"));
    await expect(h.read()).rejects.toEqual(
      platformError("retry_later", request.requestId),
    );
  });
  it.each([
    [401, platformError("unauthenticated"), "unauthenticated"],
    [429, platformError("retry_later"), "retry_later"],
    [403, platformError("denied"), "denied"],
    [500, { message: "private" }, "retry_later"],
  ])("maps read status %s without a write", async (status, body, code) => {
    const h = setup();
    h.fetch.mockResolvedValue(reply(body, Number(status), readEndpoint));
    await expect(h.read()).rejects.toMatchObject({ code });
    expect(h.fetch.mock.calls[0]?.[0]).toBe(readEndpoint);
    expect(h.dispatched).not.toHaveBeenCalled();
  });
});

it("captures transient credentials before asynchronous Auth acquisition without persisting them", async () => {
  const h = setup(),
    value = structuredClone(request),
    pendingCredentials = deferred<{
      userId: string;
      accessToken: string;
    }>();
  h.credentials.mockReturnValue(pendingCredentials.promise);
  const pending = h.write(value);
  value.configuration.provider.apiKey = "re_replaced";
  value.configuration.groupName = "Changed later";
  pendingCredentials.resolve({ userId, accessToken: accessToken() });
  expect(await pending).toEqual(receipt());
  expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(request);
});
it("accepts full valid Unicode credentials above 16 KiB and keeps them out of original reads", async () => {
  const h = setup(),
    value = {
      ...request,
      configuration: {
        ...request.configuration,
        provider: {
          provider: "smtp",
          host: "mail.example.test",
          port: 465,
          security: "tls",
          sender: "sender@example.test",
          username: "界".repeat(1024),
          password: "界".repeat(4096),
          timeoutMs: 10000,
        },
        appOrigin: "https://" + "a".repeat(1900) + ".example.test",
        groupName: "界".repeat(120),
      },
    };
  h.fetch.mockImplementation(async (url) => reply(receipt(value), 200, url));
  expect(await h.write(value)).toEqual(receipt(value));
  const bytes = new TextEncoder().encode(
    String(h.fetch.mock.calls[0]![1].body),
  );
  expect(bytes.byteLength).toBeGreaterThan(16384);
  expect(bytes.byteLength).toBeLessThan(32768);
  const publicIntent = instanceEmailConfigurationIntent(value);
  expect(await h.read(publicIntent)).toEqual(receipt(value));
  expect(String(h.fetch.mock.calls[1]![1].body)).not.toMatch(
    /username|password/,
  );
});
it("keeps current-status timeout and caller cancellation separate without notifying write observers", async () => {
  vi.useFakeTimers();
  const h = setup();
  h.fetch.mockReturnValue(new Promise(() => {}));
  const pending = expect(
    h.transport.status({ signal: h.caller.signal }),
  ).rejects.toMatchObject({ code: "retry_later" });
  await vi.advanceTimersByTimeAsync(10000);
  await pending;
  expect(vi.getTimerCount()).toBe(0);
  expect(h.dispatched).not.toHaveBeenCalled();
  h.parent.abort();
  await expect(
    h.transport.status({ signal: h.caller.signal }),
  ).rejects.toMatchObject({ code: "cancelled" });
});
