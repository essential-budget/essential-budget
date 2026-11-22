import { ageStreamChunkBytes } from "@essential-budget/core/age-stream";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  capturePortableZipRange,
  requirePortableZipRange,
  type PortableZipRange,
} from "@essential-budget/core/portable-zip-read";
import type { PortableZipSource } from "./portable-zip-read.js";
import { interruptible } from "./async-request.js";

/** One packaging/readback lifetime. The caller owns the immutable source and
 * disposable Worker; this boundary never closes caller-owned storage. */
export function openReportArchiveIo(signal: AbortSignal) {
  if (signal.aborted) throw platformError("cancelled");
  const owner = new AbortController(),
    cancel = () => owner.abort();
  signal.addEventListener("abort", cancel, { once: true });
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ioFailure: ReturnType<typeof platformErrorSchema.parse> | undefined;
  function active() {
    if (owner.signal.aborted) throw platformError("cancelled");
  }
  function progress() {
    active();
    clearTimeout(timer);
    timer = setTimeout(() => {
      expired = true;
      owner.abort();
    }, 10000);
  }
  async function run<T>(effect: (signal: AbortSignal) => Promise<T>) {
    progress();
    try {
      const value = await interruptible(effect(owner.signal), owner.signal);
      progress();
      return value;
    } catch (error) {
      const known = platformErrorSchema.safeParse(error);
      if (known.success) ioFailure = known.data;
      throw error;
    }
  }
  return {
    get signal(): AbortSignal {
      return owner.signal;
    },
    active,
    run,
    async read(source: PortableZipSource, range: PortableZipRange) {
      const checked = requirePortableZipRange(range, source.byteLength);
      const output = new Uint8Array(checked.length);
      for (
        let offset = 0;
        offset < checked.length;
        offset += ageStreamChunkBytes
      ) {
        const length = Math.min(ageStreamChunkBytes, checked.length - offset);
        const part = Object.freeze({ offset: checked.offset + offset, length });
        const value = await run((current) => source.read(part, current));
        output.set(capturePortableZipRange(value, length), offset);
      }
      active();
      return output;
    },
    failure(error: unknown, fallback: "recovery_invalid" | "recovery_failed") {
      if (signal.aborted) return platformError("cancelled");
      if (expired) return platformError("recovery_failed");
      if (ioFailure) return ioFailure;
      const known = platformErrorSchema.safeParse(error);
      return known.success
        ? known.data
        : platformError(
            error instanceof RangeError ? "recovery_memory" : fallback,
          );
    },
    close() {
      owner.abort();
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    },
  };
}
