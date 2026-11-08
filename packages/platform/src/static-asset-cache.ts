import { boundedBody } from "./response-body.js";

/** Materialize only the bundled decoder. Streaming cache insertion can require
 * additional browser blob disk reserve even when the cache has ample quota. */
export async function bufferStaticAssetResponse(
  expected: URL,
  request: Request,
  response: Response,
): Promise<Response> {
  const target = new URL(request.url);
  target.searchParams.delete("__WB_REVISION__");
  if (target.href !== expected.href || response.status !== 200) return response;
  const owner = new AbortController(),
    stop = () => owner.abort();
  request.signal.addEventListener("abort", stop, { once: true });
  if (request.signal.aborted) stop();
  const timer = setTimeout(stop, 120000);
  try {
    const bytes = await boundedBody(response, 16 * 1024 * 1024, owner.signal);
    if (!bytes.byteLength || owner.signal.aborted)
      throw new Error("Static asset body unavailable");
    const headers = new Headers(response.headers);
    headers.delete("content-encoding");
    headers.set("content-length", String(bytes.byteLength));
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", stop);
    owner.abort();
    void response.body?.cancel().catch(() => {});
  }
}
