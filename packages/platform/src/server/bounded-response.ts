import { DomainError } from "@essential-budget/core/primitives";
import { fileResponseLength } from "./hosted-file-policy.js";

export async function interruptible<T>(
  pending: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let abort: () => void = () => {};
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(new Error("request_interrupted"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([pending, interrupted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
export async function boundedBody(
  response: Pick<Response, "headers" | "body">,
  maximum: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  fileResponseLength(response.headers.get("content-length"), maximum);
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(maximum);
  let used = 0;
  try {
    for (;;) {
      const chunk = await interruptible(reader.read(), signal);
      if (chunk.done) break;
      if (used + chunk.value.byteLength > maximum)
        throw new DomainError("file_unavailable");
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
