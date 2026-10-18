import { responseLengthAllowed } from "./response-policy.js";
import { interruptible } from "./async-request.js";
export async function boundedBody(
  response: Pick<Response, "headers" | "body">,
  maximum: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (!responseLengthAllowed(response.headers.get("content-length"), maximum))
    throw new Error("Response length exceeds its bound");
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(maximum);
  let used = 0;
  try {
    for (;;) {
      const chunk = await interruptible(reader.read(), signal);
      if (chunk.done) break;
      if (used + chunk.value.byteLength > maximum)
        throw new Error("Response body exceeds its bound");
      bytes.set(chunk.value, used);
      used += chunk.value.byteLength;
    }
    return bytes.subarray(0, used);
  } finally {
    // Always request cancellation without awaiting a stalled producer. The
    // enclosing request also aborts the actual fetch and clears its deadline.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
