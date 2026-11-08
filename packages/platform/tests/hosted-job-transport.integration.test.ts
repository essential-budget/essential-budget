import { describe, expect, it, vi } from "vitest";
import { createHostedJobTransport } from "../src/server/hosted-job-transport.js";
const id = "00000000-0000-4000-8000-000000000001";
const held = { jobId: id, claimToken: id, claimFence: 1 };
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
const json = (url: string, value: unknown) =>
  responseAt(url, JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
describe("bounded internal job HTTP transport", () => {
  it("sends only the fixed SQL command, validated body and service API key", async () => {
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementation(async (url) => json(url, { state: "idle" }));
    const signal = new AbortController().signal;
    const transport = createHostedJobTransport(
      config,
      { fetch, now: () => 0 },
      signal,
    );
    await transport.claim();
    await transport.run({ ...held, batchSize: 200 });
    await transport.yield(held);
    for (const [index, [url, init]] of fetch.mock.calls.entries()) {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_job_${["claim", "run", "yield"][index]}`,
      );
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        headers: {
          apikey: config.secretKey,
          "Content-Type": "application/json",
        },
      });
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      expect(JSON.parse(String(init.body))).toEqual({
        request: [{}, { ...held, batchSize: 200 }, held][index],
      });
      expect(init.signal?.aborted).toBe(true);
    }
  });
  it("rejects invalid configuration and inputs before fetch", async () => {
    const fetch = vi.fn(async () => Response.json({}));
    expect(() =>
      createHostedJobTransport(
        { ...config, projectReference: "example.invalid" },
        { fetch, now: () => 0 },
        new AbortController().signal,
      ),
    ).toThrow(/^invalid_input$/);
    const t = createHostedJobTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    await expect(t.run({ ...held, batchSize: 201 })).rejects.toThrow(
      /^invalid_input$/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it("refuses redirects, changed final origins, HTTP errors and non-JSON replies", async () => {
    for (const kind of [
      "redirect",
      "changed",
      "error",
      "mime",
      "json",
      "utf8",
      "length",
      "overflow",
    ]) {
      const cancel = vi.fn();
      const fetch = vi.fn(async (url: string) => {
        if (kind === "json")
          return responseAt(url, "not JSON", {
            headers: { "content-type": "application/json" },
          });
        if (kind === "utf8")
          return responseAt(url, new Uint8Array([255]), {
            headers: { "content-type": "application/json" },
          });
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            if (kind === "overflow") c.enqueue(new Uint8Array(16385));
          },
          cancel,
        });
        const response = responseAt(
          kind === "changed" ? "https://example.invalid/" : url,
          body,
          {
            status: kind === "redirect" ? 302 : kind === "error" ? 503 : 200,
            headers: {
              "content-type":
                kind === "mime" ? "text/html" : "application/json",
              ...(kind === "length" ? { "content-length": "16385" } : {}),
            },
          },
        );
        return response;
      });
      const t = createHostedJobTransport(
        config,
        { fetch, now: () => 0 },
        new AbortController().signal,
      );
      await expect(t.claim()).rejects.toThrow(/^transport_outcome_unknown$/);
      expect(fetch).toHaveBeenCalledTimes(1);
      if (!["json", "utf8"].includes(kind))
        expect(cancel).toHaveBeenCalledTimes(1);
    }
  });
  it("bounds stalled response bodies and detaches the parent listener", async () => {
    const cancel = vi.fn();
    const signal = new AbortController().signal;
    const remove = vi.spyOn(signal, "removeEventListener");
    const fetch = vi.fn(async (url: string) =>
      responseAt(url, new ReadableStream<Uint8Array>({ cancel }), {
        headers: { "content-type": "application/json" },
      }),
    );
    const t = createHostedJobTransport(config, { fetch, now: () => 0 }, signal);
    await expect(t.claim()).rejects.toThrow(/^transport_outcome_unknown$/);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });
  it("cancels late response bodies after a timeout without replay", async () => {
    let resolve: ((response: Response) => void) | undefined;
    let destination = "";
    const cancel = vi.fn();
    const fetch = vi.fn((url: string) => {
      destination = url;
      return new Promise<Response>((done) => {
        resolve = done;
      });
    });
    const t = createHostedJobTransport(
      config,
      { fetch, now: () => 0 },
      new AbortController().signal,
    );
    await expect(t.claim()).rejects.toThrow(/^transport_outcome_unknown$/);
    resolve?.(
      responseAt(destination, new ReadableStream<Uint8Array>({ cancel }), {
        headers: { "content-type": "application/json" },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("never dispatches after cancellation and interrupts active uncooperative fetch", async () => {
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    const controller = new AbortController();
    const t = createHostedJobTransport(
      config,
      { fetch, now: () => 0 },
      controller.signal,
    );
    const active = t.claim();
    controller.abort();
    await expect(active).rejects.toThrow(/^transport_outcome_unknown$/);
    await expect(t.claim()).rejects.toThrow(/^transport_outcome_unknown$/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
