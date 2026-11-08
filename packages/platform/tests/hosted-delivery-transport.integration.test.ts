import { describe, expect, it, vi } from "vitest";
import { createHostedDeliveryTransport } from "../src/server/hosted-delivery-transport.js";
import { deliveryFixture } from "./delivery-fixture.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10,
};
function responseAt(
  url: string,
  body: ConstructorParameters<typeof Response>[0],
  init: ResponseInit = {},
) {
  const response = new Response(body, init);
  Object.defineProperty(response, "url", { value: url });
  return response;
}
describe("acknowledged private Broadcast transport", () => {
  it("accepts a complete maximum claim response beyond the old job reply bound", async () => {
    const batch = deliveryFixture(4, 200);
    const encoded = JSON.stringify(batch);
    expect(new TextEncoder().encode(encoded).byteLength).toBeGreaterThan(16384);
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementation(async (url) =>
        responseAt(url, encoded, {
          headers: { "content-type": "application/json" },
        }),
      );
    const transport = createHostedDeliveryTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    expect(await transport.claim()).toEqual(batch);
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_change_delivery_claim`,
    );
  });
  it("publishes only private messages using the fixed endpoint and exact empty202 acknowledgement", async () => {
    const batch = deliveryFixture(4);
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementation(async (url) => responseAt(url, "", { status: 202 }));
    const transport = createHostedDeliveryTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    expect(await transport.publish(batch)).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = fetch.mock.calls[0];
    if (!request) throw new Error("Missing synthetic request");
    expect(request[0]).toBe(
      `https://${config.projectReference}.supabase.co/realtime/v1/api/broadcast`,
    );
    expect(request[1]).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { apikey: config.secretKey, "Content-Type": "application/json" },
    });
    expect(new Headers(request[1].headers).has("authorization")).toBe(false);
    expect(JSON.parse(String(request[1].body))).toEqual({
      messages: batch.claims.map((claim) => claim.message),
    });
    expect(request[1].signal?.aborted).toBe(true);
  });
  it("sends exact fenced references for settlement and validates its JSON HTTP contract", async () => {
    const batch = deliveryFixture();
    const request = {
      claims: batch.claims.map(
        ({ scope, revision, claimToken, claimFence }) => ({
          scope,
          revision,
          claimToken,
          claimFence,
        }),
      ),
      outcome: "accepted" as const,
    };
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementation(async (url) =>
        responseAt(url, '{"accepted":1,"retrying":0,"leaseLost":0}', {
          headers: { "content-type": "application/json" },
        }),
      );
    const transport = createHostedDeliveryTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    expect(await transport.finish(request)).toEqual({
      accepted: 1,
      retrying: 0,
      leaseLost: 0,
    });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_change_delivery_finish`,
    );
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toEqual({
      request,
    });
  });
  it.each(["200", "204", "503", "body", "length", "redirect", "changed"])(
    "refuses non-acknowledgement %s without another request",
    async (kind) => {
      const fetch = vi
        .fn<(url: string, init: RequestInit) => Promise<Response>>()
        .mockImplementation(async (url) => {
          const response = responseAt(
            kind === "changed" ? "https://example.invalid/" : url,
            kind === "body" ? "unexpected" : null,
            {
              status: ["200", "204", "503"].includes(kind) ? Number(kind) : 202,
              headers: kind === "length" ? { "content-length": "1" } : {},
            },
          );
          if (kind === "redirect")
            Object.defineProperty(response, "redirected", { value: true });
          return response;
        });
      const transport = createHostedDeliveryTransport(
        config,
        { fetch, now: () => 0 },
        new AbortController().signal,
      );
      await expect(transport.publish(deliveryFixture())).rejects.toThrow(
        /^transport_outcome_unknown$/,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it("bounds an oversized delivery claim response", async () => {
    const cancel = vi.fn();
    const fetch = vi.fn(async (url: string) =>
      responseAt(
        url,
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new Uint8Array(262145));
          },
          cancel,
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const transport = createHostedDeliveryTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    await expect(transport.claim()).rejects.toThrow(
      /^transport_outcome_unknown$/,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("times out and cancels an acknowledgement body that never finishes", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const fetch = vi.fn(async (url: string) =>
        responseAt(url, new ReadableStream<Uint8Array>({ cancel }), {
          status: 202,
        }),
      );
      const transport = createHostedDeliveryTransport(
        config,
        { fetch, now: () => 0 },
        new AbortController().signal,
      );
      const pending = expect(
        transport.publish(deliveryFixture()),
      ).rejects.toThrow(/^transport_outcome_unknown$/);
      await vi.advanceTimersByTimeAsync(10);
      await pending;
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
