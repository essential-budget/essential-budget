import { afterEach, expect, it, vi } from "vitest";
import { bufferStaticAssetResponse } from "../src/static-asset-cache.js";

const expected = new URL("https://app.example.invalid/assets/decoder.wasm");
afterEach(() => vi.useRealTimers());
it("leaves unrelated, foreign, extra-query and failed responses under normal cache policy", async () => {
  for (const url of [
    "https://other.example.invalid/assets/decoder.wasm",
    "https://app.example.invalid/rest/v1/budgets",
    expected.href + "?other=1",
  ]) {
    const response = new Response("synthetic");
    expect(
      await bufferStaticAssetResponse(expected, new Request(url), response),
    ).toBe(response);
    expect(response.bodyUsed).toBe(false);
  }
  const missing = new Response("missing", { status: 404 });
  expect(
    await bufferStaticAssetResponse(expected, new Request(expected), missing),
  ).toBe(missing);
});
it("buffers exact bounded bytes and retains metadata without stale transfer encoding", async () => {
  const response = new Response(new Uint8Array([0, 97, 115, 109]), {
    headers: {
      "content-type": "application/wasm",
      "content-encoding": "br",
      "cache-control": "public, max-age=31536000",
    },
  });
  const result = await bufferStaticAssetResponse(
    expected,
    new Request(expected.href + "?__WB_REVISION__=synthetic"),
    response,
  );
  expect(result.headers.get("content-type")).toBe("application/wasm");
  expect(result.headers.get("cache-control")).toBe("public, max-age=31536000");
  expect(result.headers.get("content-encoding")).toBeNull();
  expect(result.headers.get("content-length")).toBe("4");
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(
    new Uint8Array([0, 97, 115, 109]),
  );
});
it("refuses empty bodies and both declared and streamed overflow while releasing producers", async () => {
  await expect(
    bufferStaticAssetResponse(expected, new Request(expected), new Response()),
  ).rejects.toThrow("Static asset body unavailable");
  for (const declared of [true, false]) {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (!declared) controller.enqueue(new Uint8Array(16 * 1024 * 1024 + 1));
      },
      cancel,
    });
    await expect(
      bufferStaticAssetResponse(
        expected,
        new Request(expected),
        new Response(
          body,
          declared
            ? { headers: { "content-length": String(16 * 1024 * 1024 + 1) } }
            : {},
        ),
      ),
    ).rejects.toThrow(/bound/);
    expect(cancel).toHaveBeenCalledOnce();
  }
});
it("observes cancellation before reading and while a producer is stalled", async () => {
  for (const immediate of [true, false]) {
    const owner = new AbortController(),
      cancel = vi.fn();
    if (immediate) owner.abort();
    const pending = bufferStaticAssetResponse(
        expected,
        new Request(expected, { signal: owner.signal }),
        new Response(new ReadableStream({ cancel })),
      ),
      failed = expect(pending).rejects.toThrow("request_interrupted");
    if (!immediate) owner.abort();
    await failed;
    expect(cancel).toHaveBeenCalledOnce();
  }
});
it("bounds a stalled static download without leaving a timer or reader", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const pending = bufferStaticAssetResponse(
      expected,
      new Request(expected),
      new Response(new ReadableStream({ cancel })),
    ),
    failed = expect(pending).rejects.toThrow("request_interrupted");
  await vi.advanceTimersByTimeAsync(120000);
  await failed;
  expect(cancel).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
