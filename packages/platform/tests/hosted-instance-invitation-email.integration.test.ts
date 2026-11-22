import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createHostedInstanceInvitationEmail } from "../src/hosted-instance-invitation-email.js";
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
  deferred,
} from "./instance-invitation-email-browser-fixture.js";
const endpoint = origin + "/functions/v1/instance-invitation-email",
  readEndpoint = origin + "/rest/v1/rpc/fn_instance_invitation_email_read";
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
  const transport = createHostedInstanceInvitationEmail(input);
  return {
    input,
    parent,
    caller,
    dispatched,
    fetch,
    credentials,
    transport,
    send: (value: unknown = request) =>
      transport.send(value, { signal: caller.signal, dispatched }),
    read: (value: unknown = intent) =>
      transport.read(value, { signal: caller.signal }),
  };
}
afterEach(() => vi.useRealTimers());
describe("current administrator invitation email transport", () => {
  it("sends one explicit transient request to the selected endpoint", async () => {
    const h = setup(),
      result = await h.send({ ...request, recipient: " MEMBER@EXAMPLE.TEST " });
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
  it("checks an original using only the authenticated read RPC and digest intent", async () => {
    const h = setup();
    expect(await h.read()).toEqual(receipt());
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(readEndpoint);
    expect(JSON.parse(String(init.body))).toEqual({ request: intent });
    expect(init.body).not.toContain(request.token);
    expect(h.dispatched).not.toHaveBeenCalled();
    h.fetch.mockImplementation(async (url) => reply(null, 200, url));
    expect(await h.read()).toBeNull();
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      readEndpoint,
      readEndpoint,
    ]);
  });
  it.each(["attempting", "unknown", "accepted", "rejected"] as const)(
    "returns the exact %s original state",
    async (state) => {
      const h = setup();
      h.fetch.mockImplementation(async (url) =>
        reply(receipt(state), 200, url),
      );
      expect(await h.send()).toEqual(receipt(state));
      expect(await h.read()).toEqual(receipt(state));
    },
  );
  it("captures owners and caller dispatch callback before credentials settle", async () => {
    const h = setup(),
      pendingCredential = deferred<{ userId: string; accessToken: string }>();
    h.credentials.mockReturnValue(pendingCredential.promise);
    const original = vi.fn(),
      replacement = vi.fn(),
      options = { signal: h.caller.signal, dispatched: original };
    const pending = h.transport.send(request, options);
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
    await expect(h.send(value)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.credentials).not.toHaveBeenCalled();
  });
  it("refuses raw token recovery and invalid construction scope", async () => {
    const h = setup();
    await expect(
      h.read({ ...intent, token: request.token }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    for (const input of [
      { ...h.input, sessionId: "bad" },
      { ...h.input, context: { ...context, connectionId: other } },
      { ...h.input, connection: { ...connection, projectReference: "bad" } },
    ])
      expect(() => createHostedInstanceInvitationEmail(input)).toThrow();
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
    await expect(h.send()).rejects.toMatchObject({ code: "unauthenticated" });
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
    await expect(h.send()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each(["parent", "caller"] as const)(
    "does not acquire credentials after %s cancellation",
    async (source) => {
      const h = setup();
      h[source].abort();
      await expect(h.send()).rejects.toMatchObject({ code: "cancelled" });
      expect(h.credentials).not.toHaveBeenCalled();
    },
  );
  it("does not dispatch when the observer cancels or fails", async () => {
    const h = setup();
    h.dispatched.mockImplementation(() => h.caller.abort());
    await expect(h.send()).rejects.toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
    const other = setup();
    other.dispatched.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    await expect(other.send()).rejects.toMatchObject({ code: "retry_later" });
    expect(other.fetch).not.toHaveBeenCalled();
  });
  it.each(["send", "read"] as const)(
    "bounds %s credentials and in-flight waits",
    async (kind) => {
      vi.useFakeTimers();
      const h = setup();
      h.credentials.mockReturnValue(new Promise(() => {}));
      const first = expect(h[kind]()).rejects.toMatchObject({
        code: "retry_later",
      });
      await vi.advanceTimersByTimeAsync(kind === "send" ? 40_000 : 10_000);
      await first;
      expect(h.fetch).not.toHaveBeenCalled();
      h.credentials.mockResolvedValue({ userId, accessToken: accessToken() });
      h.fetch.mockReturnValue(new Promise(() => {}));
      const second = expect(h[kind]()).rejects.toMatchObject({
        code: kind === "send" ? "transport_outcome_unknown" : "retry_later",
      });
      await vi.advanceTimersByTimeAsync(kind === "send" ? 40_000 : 10_000);
      await second;
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("cancels late response bodies after an interrupted dispatched request", async () => {
    const h = setup(),
      late = deferred<Response>();
    h.fetch.mockReturnValue(late.promise);
    const pending = h.send();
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
    await expect(h.send()).rejects.toEqual(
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
    await expect(h.send()).rejects.toEqual(
      platformError("capability_unavailable", request.requestId),
    );
    h.fetch.mockResolvedValue(
      reply(platformError("denied", other), 403, endpoint),
    );
    await expect(h.send()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    h.fetch.mockRejectedValue(new Error("private provider diagnostic"));
    await expect(h.read()).rejects.toEqual(
      platformError("retry_later", request.requestId),
    );
  });
  it.each([
    [401, {}, "unauthenticated"],
    [429, {}, "retry_later"],
    [403, { code: "42501", message: "denied" }, "denied"],
    [500, { message: "private" }, "retry_later"],
  ])("maps read status %s without another send", async (status, body, code) => {
    const h = setup();
    h.fetch.mockResolvedValue(reply(body, Number(status), readEndpoint));
    await expect(h.read()).rejects.toMatchObject({ code });
    expect(h.fetch.mock.calls[0]?.[0]).toBe(readEndpoint);
    expect(h.dispatched).not.toHaveBeenCalled();
  });
});
