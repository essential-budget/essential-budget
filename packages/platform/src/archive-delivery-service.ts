import {
  archiveDeliveryRegistrationSchema,
  archiveDeliveryClientSchema,
  archiveDeliveryId,
  archiveDeliveryPathPrefix,
  archiveDeliveryUrl,
  archiveDeliveryAttachmentName,
  matchesArchiveDeliveryClient,
  type ArchiveDeliveryOffer,
} from "@essential-budget/core/archive-delivery";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { createArchiveDeliveryStream } from "./archive-delivery-stream.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import { interruptible } from "./async-request.js";
interface Offer {
  value: ArchiveDeliveryOffer;
  clientId: string;
  port: ArchiveDeliveryPort;
  consuming: boolean;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  finish(): void;
  idleMessage(): void;
}

/** Same-origin, one-use capabilities. Registration is bound to an actual window
 * Client; attachment navigation may omit clientId in WebKit. Offer state is
 * ephemeral: worker restart invalidates it and the caller must register again. */
export function createArchiveDeliveryService(input: {
  scope: string;
  client(id: string): Promise<unknown>;
  signal: AbortSignal;
}) {
  const scope = input.scope,
    lifetime = input.signal,
    findClient = input.client.bind(input);
  const origin = new URL(scope).origin;
  const prefix = archiveDeliveryPathPrefix(scope);
  const offers = new Map<string, Offer>();
  const operations = new Set<AbortController>();
  let closed = false;
  function remove(entry: Offer) {
    if (offers.get(entry.value.id) !== entry) return;
    offers.delete(entry.value.id);
    clearTimeout(entry.timer);
    entry.port.removeEventListener("message", entry.idleMessage);
    entry.port.removeEventListener("messageerror", entry.idleMessage);
    if (entry.consuming) entry.controller.abort();
    else {
      try {
        entry.port.postMessage({ id: entry.value.id, operation: "cancel" });
      } catch {
        /* Vanished producer. */
      }
      entry.port.close();
    }
    entry.finish();
  }
  const abort = () => {
    for (const operation of operations) operation.abort();
    for (const entry of offers.values()) remove(entry);
  };
  lifetime.addEventListener("abort", abort, { once: true });
  function refusal(status: number) {
    return new Response(null, {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return Object.freeze({
    dispose() {
      closed = true;
      lifetime.removeEventListener("abort", abort);
      abort();
    },
    /** Call event.waitUntil with this promise; the acknowledgment travels over the
     * second port immediately. The first port is transferred producer ownership. */
    async register(
      value: unknown,
      source: unknown,
      ports: readonly ArchiveDeliveryPort[],
    ): Promise<void> {
      const parsed = archiveDeliveryRegistrationSchema.safeParse(value);
      const client = archiveDeliveryClientSchema.safeParse(source);
      const producer = ports[0],
        acknowledgment = ports[1];
      const operation = new AbortController(),
        cancel = () => operation.abort();
      const timer = setTimeout(cancel, 10000);
      lifetime.addEventListener("abort", cancel, { once: true });
      let accepted: Offer | undefined;
      try {
        if (closed || lifetime.aborted) throw platformError("cancelled");
        if (
          !parsed.success ||
          !client.success ||
          ports.length !== 2 ||
          !producer ||
          !acknowledgment ||
          producer === acknowledgment ||
          !matchesArchiveDeliveryClient(scope, client.data.url)
        )
          throw platformError("invalid_input");
        if (operations.size >= 4) throw platformError("retry_later");
        operations.add(operation);
        const live = archiveDeliveryClientSchema.safeParse(
          await interruptible(
            Promise.resolve().then(() => {
              if (operation.signal.aborted)
                throw platformError(
                  closed || lifetime.aborted ? "cancelled" : "retry_later",
                );
              return findClient(client.data.id);
            }),
            operation.signal,
          ),
        );
        if (closed || lifetime.aborted) throw platformError("cancelled");
        if (operation.signal.aborted) throw platformError("retry_later");
        if (
          !live.success ||
          live.data.id !== client.data.id ||
          live.data.url !== client.data.url ||
          !matchesArchiveDeliveryClient(scope, live.data.url)
        )
          throw platformError("denied");
        if (
          offers.has(parsed.data.id) ||
          Array.from(offers.values()).some(
            (entry) => entry.clientId === live.data.id,
          )
        )
          throw platformError("retry_later");
        let finish!: () => void;
        const finished = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const entry: Offer = {
          value: {
            id: parsed.data.id,
            bytes: parsed.data.bytes,
            kind: parsed.data.kind,
          },
          clientId: live.data.id,
          port: producer,
          consuming: false,
          controller: new AbortController(),
          timer: setTimeout(() => remove(entry), 60000),
          finish,
          idleMessage: () => remove(entry),
        };
        offers.set(entry.value.id, entry);
        accepted = entry;
        producer.addEventListener("message", entry.idleMessage);
        producer.addEventListener("messageerror", entry.idleMessage);
        producer.start();
        acknowledgment.postMessage({
          id: entry.value.id,
          state: "registered",
          url: archiveDeliveryUrl(scope, entry.value.id),
        });
        acknowledgment.close();
        clearTimeout(timer);
        lifetime.removeEventListener("abort", cancel);
        await finished;
      } catch (error) {
        if (accepted) remove(accepted);
        else if (producer && parsed.success) {
          try {
            producer.postMessage({ id: parsed.data.id, operation: "cancel" });
          } catch {
            /* Vanished producer. */
          }
        }
        const known = platformErrorSchema.safeParse(error);
        if (acknowledgment && parsed.success) {
          try {
            acknowledgment.postMessage({
              id: parsed.data.id,
              state: "failed",
              error: known.success
                ? known.data
                : platformError(
                    closed || lifetime.aborted
                      ? "cancelled"
                      : operation.signal.aborted
                        ? "retry_later"
                        : "recovery_failed",
                  ),
            });
          } catch {
            /* Vanished caller. */
          }
        }
        for (const port of ports) port.close();
      } finally {
        clearTimeout(timer);
        operations.delete(operation);
        operation.abort();
        lifetime.removeEventListener("abort", cancel);
      }
    },
    respond(
      request: Request,
      clientId: string,
    ): { response: Response; finished: Promise<unknown> } | null {
      const url = new URL(request.url);
      if (url.origin !== origin || !url.pathname.startsWith(prefix))
        return null;
      const immediate = (response: Response) => ({
        response,
        finished: Promise.resolve(),
      });
      if (closed || lifetime.aborted) return immediate(refusal(503));
      if (request.method !== "GET") return immediate(refusal(405));
      const id = archiveDeliveryId(scope, request.url),
        entry = id === null ? undefined : offers.get(id);
      if (!entry) return immediate(refusal(404));
      if (clientId && clientId !== entry.clientId)
        return immediate(refusal(403));
      if (entry.consuming) return immediate(refusal(410));
      if (request.headers.has("range")) return immediate(refusal(416));
      entry.port.removeEventListener("message", entry.idleMessage);
      entry.port.removeEventListener("messageerror", entry.idleMessage);
      entry.consuming = true;
      clearTimeout(entry.timer);
      try {
        const delivered = createArchiveDeliveryStream({
          offer: entry.value,
          port: entry.port,
          signal: entry.controller.signal,
        });
        return {
          response: new Response(delivered.stream, {
            headers: {
              "Content-Type": "application/zip",
              "Content-Disposition": `attachment; filename="${archiveDeliveryAttachmentName(entry.value)}"`,
              "Content-Length": String(entry.value.bytes),
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          }),
          finished: delivered.finished.finally(() => remove(entry)),
        };
      } catch {
        remove(entry);
        return immediate(refusal(500));
      }
    },
  });
}
