import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import {
  archiveDeliveryOfferSchema,
  requireArchiveDeliveryRequest,
  nextArchiveDeliveryRange,
} from "@essential-budget/core/archive-delivery";
import { capturePortableZipRange } from "@essential-budget/core/portable-zip-read";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { PortableZipSource } from "./portable-zip-read.js";
import { interruptible } from "./async-request.js";

/** Own this port until completion. The caller owns the verified immutable source,
 * its disposal, and final Worker termination. No source bytes are retained after
 * a successful transfer; one bounded read is admitted at a time. */
export function serveArchiveDelivery(input: {
  offer: unknown;
  source: PortableZipSource;
  port: ArchiveDeliveryPort;
  signal: AbortSignal;
}): Promise<"delivered" | "cancelled"> {
  return new Promise((resolve, reject) => {
    const { port, signal } = input;
    const parsed = archiveDeliveryOfferSchema.safeParse(input.offer);
    if (!parsed.success || parsed.data.bytes !== input.source.byteLength) {
      port.close();
      reject(platformError("invalid_input"));
      return;
    }
    const offer = parsed.data,
      controller = new AbortController();
    const read = input.source.read.bind(input.source);
    let active = true,
      busy = false,
      offset = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function cleanup() {
      active = false;
      clearTimeout(timer);
      controller.abort();
      signal.removeEventListener("abort", cancel);
      port.removeEventListener("message", message);
      port.removeEventListener("messageerror", messageError);
      port.close();
    }
    function fail(error: unknown) {
      if (!active) return;
      const known = platformErrorSchema.safeParse(error);
      const failure = known.success
        ? known.data
        : platformError(
            error instanceof RangeError
              ? "recovery_memory"
              : "recovery_invalid",
          );
      try {
        port.postMessage({ id: offer.id, state: "failed", error: failure });
      } catch {
        /* The peer may already be unavailable. */
      }
      cleanup();
      reject(failure);
    }
    function cancel() {
      fail(platformError("cancelled"));
    }
    function messageError() {
      fail(platformError("recovery_failed"));
    }
    function message(event: Event) {
      if (!active) return;
      try {
        const request = requireArchiveDeliveryRequest(
          "data" in event ? event.data : undefined,
          offer,
          offset,
        );
        if (request.operation === "cancel") {
          cleanup();
          resolve("cancelled");
          return;
        }
        if (busy) throw platformError("recovery_invalid");
        if (request.operation === "complete") {
          cleanup();
          resolve("delivered");
          return;
        }
        const range = nextArchiveDeliveryRange(offer, offset);
        if (range === null) throw platformError("recovery_invalid");
        busy = true;
        timer = setTimeout(() => fail(platformError("retry_later")), 10000);
        void interruptible(
          Promise.resolve().then(() => {
            if (!active) throw platformError("cancelled");
            return read(Object.freeze(range), controller.signal);
          }),
          controller.signal,
        )
          .then((value) => {
            if (!active) return;
            const bytes = capturePortableZipRange(value, range.length);
            port.postMessage({ id: offer.id, state: "chunk", offset, bytes }, [
              bytes.buffer,
            ]);
            offset += range.length;
            busy = false;
            clearTimeout(timer);
          })
          .catch(fail);
      } catch (error) {
        fail(error);
      }
    }
    port.addEventListener("message", message);
    port.addEventListener("messageerror", messageError);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    else port.start();
  });
}
