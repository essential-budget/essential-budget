import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createHostedInstanceAdmission } from "../src/hosted-instance-admission.js";
import {
  accessToken,
  connection,
  create,
  endpoint,
  existing,
  other,
  receipt,
  reply,
  sessionId,
  userId,
} from "./instance-admission-browser-fixture.js";

function setup(authenticated = false) {
  const lifetime = new AbortController(),
    caller = new AbortController();
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => reply(),
  );
  const credentials = vi.fn(async () => ({
    userId,
    accessToken: accessToken(),
  }));
  const input = {
    connection: { ...connection },
    lifetime: lifetime.signal,
    fetch,
    auth: authenticated ? { userId, sessionId, credentials } : null,
  };
  const transport = createHostedInstanceAdmission(input),
    dispatched = vi.fn();
  return {
    lifetime,
    caller,
    fetch,
    credentials,
    input,
    transport,
    dispatched,
    execute: (request: unknown = authenticated ? existing : create) =>
      transport.execute(request, { signal: caller.signal, dispatched }),
  };
}
afterEach(() => vi.useRealTimers());
describe("selected-project pre-membership admission transport", () => {
  it("captures the dispatch boundary before asynchronous credential acquisition", async () => {
    const h = setup(true);
    let release:
      ((value: { userId: string; accessToken: string }) => void) | undefined;
    h.credentials.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const original = vi.fn(),
      replacement = vi.fn();
    const options = { signal: h.caller.signal, dispatched: original };
    const pending = h.transport.execute(existing, options);
    options.dispatched = replacement;
    release!({ userId, accessToken: accessToken() });
    await pending;
    expect(original).toHaveBeenCalledOnce();
    expect(replacement).not.toHaveBeenCalled();
  });
  it("sends one transient new-account request and returns only a correlated immutable receipt", async () => {
    const h = setup();
    const result = await h.execute();
    expect(result).toEqual(receipt);
    expect(Object.isFrozen(result)).toBe(true);
    expect(h.credentials).not.toHaveBeenCalled();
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
    expect(JSON.parse(String(init.body))).toEqual({
      ...create,
      email: "join@example.test",
    });
    expect(init.signal?.aborted).toBe(true);
  });
  it("uses only a matching current project, subject and session for existing accounts", async () => {
    const h = setup(true);
    await expect(h.execute()).resolves.toEqual(receipt);
    expect(h.credentials).toHaveBeenCalledOnce();
    expect(h.fetch.mock.calls[0]![1].headers).toMatchObject({
      Authorization: `Bearer ${accessToken()}`,
    });
    expect(h.fetch.mock.calls[0]![1].body).toBe(JSON.stringify(existing));
  });
  it("captures configuration and effect owners before callers can replace them", async () => {
    const h = setup(true);
    h.input.connection.projectReference = "b".repeat(20);
    h.input.fetch = vi.fn();
    h.input.auth!.userId = other;
    h.input.auth!.credentials = vi.fn();
    await h.execute();
    expect(h.fetch.mock.calls[0]![0]).toBe(endpoint);
    expect(h.credentials).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    { ...create, token: "bad" },
    { ...create, password: "" },
    { ...create, actorId: userId },
  ])("rejects invalid public requests before dispatch %j", async (value) => {
    const h = setup();
    await expect(h.execute(value)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "requires the explicit matching account mode (authenticated=%s)",
    async (authenticated) => {
      const h = setup(authenticated);
      await expect(
        h.execute(authenticated ? create : existing),
      ).rejects.toMatchObject({ code: "unauthenticated" });
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it.each([
    { sub: other },
    { session_id: other },
    { iss: "https://wrong.example/auth/v1" },
    { role: "service_role" },
  ])("refuses substituted credential claims %j", async (claims) => {
    const h = setup(true);
    h.credentials.mockResolvedValue({
      userId,
      accessToken: accessToken(claims),
    });
    await expect(h.execute()).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each(["caller", "lifetime"] as const)(
    "refuses already cancelled %s without IO",
    async (source) => {
      const h = setup(true);
      h[source].abort();
      await expect(h.execute()).rejects.toMatchObject({ code: "cancelled" });
      expect(h.credentials).not.toHaveBeenCalled();
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it("bounds stalled credential acquisition without claiming a dispatched mutation", async () => {
    vi.useFakeTimers();
    const h = setup(true);
    h.credentials.mockImplementation(() => new Promise(() => {}));
    const result = expect(h.execute()).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not dispatch if its journal boundary retires the lifetime", async () => {
    const h = setup();
    h.dispatched.mockImplementation(() => h.lifetime.abort());
    await expect(h.execute()).rejects.toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("sanitizes credential and journal failures without exposing provider messages", async () => {
    const h = setup(true);
    h.credentials.mockRejectedValue(new Error(create.password));
    await expect(h.execute()).rejects.toEqual(
      platformError("retry_later", create.requestId),
    );
    const noAuth = setup();
    noAuth.dispatched.mockImplementation(() => {
      throw new Error(create.token);
    });
    await expect(noAuth.execute()).rejects.toEqual(
      platformError("retry_later", create.requestId),
    );
    expect(noAuth.fetch).not.toHaveBeenCalled();
  });
  it.each(["throw", "timeout", "caller", "lifetime"] as const)(
    "preserves uncertainty after dispatch on %s without replay",
    async (mode) => {
      vi.useFakeTimers();
      const h = setup();
      h.fetch.mockImplementation(async () => {
        if (mode === "throw") throw new Error(create.password);
        if (mode === "caller" || mode === "lifetime") h[mode].abort();
        return new Promise(() => {});
      });
      const result = expect(h.execute()).rejects.toEqual(
        platformError("transport_outcome_unknown", create.requestId),
      );
      if (mode === "timeout") await vi.advanceTimersByTimeAsync(10_000);
      await result;
      expect(h.fetch).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each([
    null,
    { ...receipt, requestId: other },
    { ...receipt, invitationId: other },
    { ...receipt, token: create.token },
    { ...receipt, scopeRevision: 0 },
    { ...receipt, invitationVersion: 1 },
  ])("rejects malformed or unrelated receipts %j", async (body) => {
    const h = setup();
    h.fetch.mockResolvedValue(reply(body));
    await expect(h.execute()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
  });
  it("does not accept another account's valid receipt", async () => {
    const h = setup(true);
    h.fetch.mockResolvedValue(reply({ ...receipt, actorId: other }));
    await expect(h.execute()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
  });
  it.each([
    "origin",
    "redirect",
    "type",
    "cache",
    "json",
    "length",
    "bytes",
    "utf8",
    "status",
  ])("rejects an unsafe or unbounded reply: %s", async (failure) => {
    const h = setup();
    let response = reply();
    if (failure === "origin")
      response = reply(receipt, 200, "https://wrong.example");
    if (failure === "redirect")
      Object.defineProperty(response, "redirected", { value: true });
    if (failure === "type") response.headers.set("content-type", "text/plain");
    if (failure === "cache") response.headers.delete("cache-control");
    if (failure === "length") response.headers.set("content-length", "16385");
    if (["json", "bytes", "utf8"].includes(failure)) {
      response = new Response(
        failure === "json"
          ? "{"
          : failure === "bytes"
            ? "x".repeat(16385)
            : new Uint8Array([255]),
        {
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
          },
        },
      );
      Object.defineProperty(response, "url", { value: endpoint });
    }
    if (failure === "status") response = reply(receipt, 201);
    h.fetch.mockResolvedValue(response);
    await expect(h.execute()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.fetch).toHaveBeenCalledOnce();
  });
  it.each([
    [400, "invalid_input"],
    [401, "unauthenticated"],
    [403, "denied"],
    [409, "duplicate_identity"],
    [503, "transport_outcome_unknown"],
  ] as const)(
    "returns only portable endpoint refusals %s/%s",
    async (status, code) => {
      const h = setup();
      h.fetch.mockResolvedValue(reply(platformError(code), status));
      await expect(h.execute()).rejects.toEqual(
        platformError(code, create.requestId),
      );
    },
  );
  it.each([
    platformError("denied", other),
    { ...platformError("denied"), detail: create.password },
    { message: create.token },
  ])("does not trust unrelated or detailed error bodies %j", async (body) => {
    const h = setup();
    h.fetch.mockResolvedValue(reply(body, 403));
    await expect(h.execute()).rejects.toEqual(
      platformError("transport_outcome_unknown", create.requestId),
    );
  });
  it("cancels a late response body after lifetime retirement", async () => {
    const h = setup();
    let deliver: ((value: Response) => void) | undefined;
    h.fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    const result = expect(h.execute()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    h.lifetime.abort();
    await result;
    const response = reply(),
      cancel = vi.spyOn(response.body!, "cancel");
    deliver!(response);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("bounds a stalled reply stream and releases its reader", async () => {
    vi.useFakeTimers();
    const h = setup(),
      cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const response = new Response(body, {
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    });
    Object.defineProperty(response, "url", { value: endpoint });
    h.fetch.mockResolvedValue(response);
    const result = expect(h.execute()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(body.locked).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
