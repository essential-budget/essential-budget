import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import {
  archiveDeliveryOfferSchema,
  captureArchiveDeliveryReply,
  nextArchiveDeliveryRange,
} from "@essential-budget/core/archive-delivery";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";

/** The service-worker side retains at most one queued chunk and one pending read.
 * Completion means bytes were handed to the browser stream, not an OS save/fsync.
 * The returned outcome always resolves; stream consumers receive typed failures. */
export function createArchiveDeliveryStream(input: {
  offer: unknown;
  port: ArchiveDeliveryPort;
  signal: AbortSignal;
}) {
  const { port, signal } = input;
  const parsed = archiveDeliveryOfferSchema.safeParse(input.offer);
  if (!parsed.success) {
    port.close();
    throw platformError("invalid_input");
  }
  const offer = parsed.data;
  let active = true,
    offset = 0;
  let controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>;
  let pending:
    | {
        resolve(bytes: Uint8Array<ArrayBuffer>): void;
        reject(error: PlatformError): void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let complete!: (state: "delivered" | "cancelled" | "failed") => void;
  const finished = new Promise<"delivered" | "cancelled" | "failed">(
    (resolve) => {
      complete = resolve;
    },
  );
  function cleanup(
    state: "delivered" | "cancelled" | "failed",
    failure = platformError("cancelled"),
  ) {
    if (!active) return;
    active = false;
    const current = pending;
    pending = undefined;
    clearTimeout(current?.timer);
    current?.reject(failure);
    signal.removeEventListener("abort", abort);
    port.removeEventListener("message", message);
    port.removeEventListener("messageerror", messageError);
    port.close();
    complete(state);
  }
  function notifyCancel() {
    try {
      port.postMessage({ id: offer.id, operation: "cancel" });
    } catch {
      /* Closing a vanished peer still disposes this stream. */
    }
  }
  function fail(error: unknown) {
    if (!active) return;
    const known = platformErrorSchema.safeParse(error);
    const failure = known.success
      ? known.data
      : platformError(
          error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
        );
    notifyCancel();
    cleanup("failed", failure);
    controller.error(failure);
  }
  function abort() {
    fail(platformError("cancelled"));
  }
  function messageError() {
    fail(platformError("recovery_failed"));
  }
  function message(event: Event) {
    if (!active) return;
    try {
      if (!pending) throw platformError("recovery_invalid");
      const reply = captureArchiveDeliveryReply(
        "data" in event ? event.data : undefined,
        offer,
        offset,
      );
      if (reply.state === "failed") throw reply.error;
      const current = pending;
      pending = undefined;
      clearTimeout(current.timer);
      current.resolve(reply.bytes);
    } catch (error) {
      fail(error);
    }
  }
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      start(value) {
        controller = value;
        port.addEventListener("message", message);
        port.addEventListener("messageerror", messageError);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        else port.start();
      },
      async pull() {
        if (!active) return;
        try {
          const range = nextArchiveDeliveryRange(offer, offset);
          if (range === null) {
            port.postMessage({ id: offer.id, operation: "complete" });
            controller.close();
            cleanup("delivered");
            return;
          }
          const response = new Promise<Uint8Array<ArrayBuffer>>(
            (resolve, reject) => {
              pending = {
                resolve,
                reject,
                timer: setTimeout(
                  () => fail(platformError("retry_later")),
                  10000,
                ),
              };
            },
          );
          // Observe synchronous postMessage failure through the same pending promise.
          try {
            port.postMessage({ id: offer.id, operation: "read", offset });
          } catch (error) {
            fail(error);
          }
          const bytes = await response;
          if (!active) return;
          offset += bytes.length;
          controller.enqueue(bytes);
        } catch (error) {
          fail(error);
        }
      },
      cancel() {
        notifyCancel();
        cleanup("cancelled");
      },
    },
    { highWaterMark: 1 },
  );
  return Object.freeze({ stream, finished });
}
