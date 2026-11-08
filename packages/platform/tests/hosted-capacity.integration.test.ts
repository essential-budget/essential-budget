import { describe, expect, it, vi } from "vitest";
import { createHostedCapacityReader } from "../src/server/hosted-capacity.js";
import { createHostedServiceExchange } from "../src/server/hosted-service-exchange.js";
import { hostedCapacityUrl } from "../src/server/hosted-capacity-policy.js";
import {
  capacityMetrics,
  capacityNow,
  capacityReference,
} from "./hosted-capacity-fixture.js";

const config = {
  projectReference: capacityReference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const url = hostedCapacityUrl(capacityReference);
function response(
  body: ConstructorParameters<typeof Response>[0] = capacityMetrics,
  init: ResponseInit = {},
) {
  const value = new Response(body, {
    headers: { "content-type": "text/plain" },
    ...init,
  });
  Object.defineProperty(value, "url", { value: url, configurable: true });
  return value;
}
function harness(timeoutMs = 1000) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const controller = new AbortController();
  const effects = { fetch, now: () => 0, wallNow: () => capacityNow };
  const input = { ...config, timeoutMs };
  return {
    fetch,
    controller,
    read: createHostedCapacityReader(input, effects, controller.signal),
    exchange: createHostedServiceExchange(input, effects, controller.signal),
  };
}

describe("bounded server-side database capacity observation", () => {
  it("uses the existing secret only for a fixed own-project HTTPS metrics GET", async () => {
    const h = harness();
    h.fetch.mockResolvedValue(response());
    await expect(h.read()).resolves.toEqual({
      availableBytes: 805306368,
      totalBytes: 1073741824,
      sampledAt: capacityNow,
    });
    const [destination, init] = h.fetch.mock.calls[0]!;
    expect(destination).toBe(url);
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({
      Authorization: "Basic " + btoa("username:" + config.secretKey),
      Accept: "text/plain;version=0.0.4",
      "Cache-Control": "no-cache",
    });
    expect(init.signal?.aborted).toBe(true);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects a broadened destination, method, body or credential mode before fetching", async () => {
    const h = harness();
    const plan = {
      url,
      method: "GET" as const,
      response: { kind: "database-metrics" as const },
    };
    for (const override of [
      { url: "https://example.invalid/metrics" },
      { url: url + "?redirect=other" },
      { url: url.replace("https:", "http:") },
      { url: `https://${capacityReference}.supabase.co/rest/v1/rpc/arbitrary` },
      { method: "POST" as const },
      { body: "{}" },
      { contentType: "application/json" as const },
      { immutableUpload: true as const },
      { userToken: "fixture.user.signature" },
    ])
      await expect(
        h.exchange.send({ ...plan, ...override }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.exchange.send({ ...plan, userToken: "untrusted" }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("refuses HTTP errors, redirects, wrong content types, malformed text and excessive bodies", async () => {
    for (const build of [
      () => response("denied", { status: 401 }),
      () => response("busy", { status: 429 }),
      () => response("offline", { status: 503 }),
      () => response("redirect", { status: 302 }),
      () =>
        response(capacityMetrics, {
          headers: { "content-type": "application/json" },
        }),
      () =>
        response(new TextEncoder().encode(capacityMetrics), { headers: {} }),
      () => response(new Uint8Array([0xff, 0xfe])),
      () => response("x".repeat(2 * 1024 * 1024 + 1)),
      () => {
        const reply = response();
        Object.defineProperty(reply, "redirected", { value: true });
        return reply;
      },
      () => {
        const reply = response();
        Object.defineProperty(reply, "url", {
          value: "https://example.invalid/metrics",
        });
        return reply;
      },
    ]) {
      const h = harness();
      h.fetch.mockResolvedValue(build());
      await expect(h.read()).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("sanitizes invalid, stale and inconsistent capacity instead of exposing raw provider data", async () => {
    for (const body of [
      "provider-private-message\n",
      capacityMetrics.replace("8.05306368e+08", "-1"),
      capacityMetrics.replace(String(capacityNow / 1000), "1"),
    ]) {
      const h = harness();
      h.fetch.mockResolvedValue(response(body));
      await expect(h.read()).rejects.toMatchObject({
        code: "capability_unavailable",
        message: "capability_unavailable",
      });
    }
  });
  it("aborts before dispatch, bounds a hanging fetch and cancels a late response body", async () => {
    const cancelled = harness();
    cancelled.controller.abort();
    await expect(cancelled.read()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(cancelled.fetch).not.toHaveBeenCalled();
    const h = harness(10);
    let resolve!: (value: Response) => void;
    h.fetch.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await expect(h.read()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const cancel = vi.fn();
    resolve(response(new ReadableStream({ cancel })));
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(h.fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
  });
  it("cancels a hanging response stream on session interruption", async () => {
    const h = harness();
    const cancel = vi.fn();
    h.fetch.mockResolvedValue(response(new ReadableStream({ cancel })));
    const outcome = expect(h.read()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledOnce());
    h.controller.abort();
    await outcome;
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  });
});
