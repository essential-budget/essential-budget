import { ZodError } from "zod";
import {
  archiveDeliveryRegistrationSchema,
  requireArchiveDeliveryRegistration,
  requireArchiveDeliveryWorker,
} from "@essential-budget/core/archive-delivery";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";

interface DeliveryWorker {
  readonly state: string;
  readonly scriptURL: string;
  postMessage(value: unknown, ports: readonly object[]): void;
}
export interface ArchiveDeliveryWorkers {
  readonly controller: DeliveryWorker | null;
  getRegistration(url: string): Promise<
    | {
        scope: string;
        active: DeliveryWorker | null;
      }
    | undefined
  >;
  addEventListener(type: "controllerchange", listener: () => void): void;
  removeEventListener(type: "controllerchange", listener: () => void): void;
}

/** Register only with the current app worker. No unbounded ready promise, URL
 * supplied by a producer, retained credentials or whole-file Blob is involved. */
export function createBrowserArchiveDelivery(input: {
  base: string;
  workers: ArchiveDeliveryWorkers;
  createChannel(): { port1: ArchiveDeliveryPort; port2: ArchiveDeliveryPort };
}) {
  return {
    async register(
      value: unknown,
      producer: ArchiveDeliveryPort,
      signal: AbortSignal,
    ) {
      const deadline = new AbortController();
      let failure: PlatformError | undefined;
      let channel: ReturnType<typeof input.createChannel> | undefined;
      let message: ((event: Event) => void) | undefined;
      const stop = (error: PlatformError) => {
        failure ??= error;
        deadline.abort();
      };
      const cancel = () => stop(platformError("cancelled"));
      const changed = () => stop(platformError("retry_later"));
      const invalid = () => stop(platformError("recovery_invalid"));
      const timer = setTimeout(changed, 10000);
      let accepted = false;
      try {
        signal.addEventListener("abort", cancel, { once: true });
        input.workers.addEventListener("controllerchange", changed);
        if (signal.aborted) cancel();
        if (deadline.signal.aborted) throw failure;
        const offer = archiveDeliveryRegistrationSchema.parse({
          ...archiveDeliveryRegistrationSchema
            .omit({ operation: true })
            .parse(value),
          operation: "archive-download",
        });
        const target = input.workers.controller;
        if (!target) throw platformError("retry_later");
        const registration = await interruptible(
          input.workers.getRegistration(input.base),
          deadline.signal,
        );
        if (deadline.signal.aborted) throw failure;
        if (
          !registration ||
          registration.active !== target ||
          input.workers.controller !== target
        )
          throw platformError("retry_later");
        requireArchiveDeliveryWorker(input.base, {
          scope: registration.scope,
          scriptURL: target.scriptURL,
          state: target.state,
        });
        channel = input.createChannel();
        const acknowledgment = new Promise<string>((resolve, reject) => {
          message = (event) => {
            try {
              if (
                "ports" in event &&
                Array.isArray(event.ports) &&
                event.ports.length
              ) {
                for (const port of event.ports) port.close();
                throw platformError("recovery_invalid");
              }
              const reply = requireArchiveDeliveryRegistration(
                "data" in event ? event.data : undefined,
                value,
                input.base,
              );
              if (reply.state === "failed") reject(reply.error);
              else resolve(reply.url);
            } catch (error) {
              reject(
                error instanceof ZodError
                  ? platformError("invalid_input")
                  : archiveIndexFailure(error),
              );
            }
          };
          channel!.port1.addEventListener("message", message);
          channel!.port1.addEventListener("messageerror", invalid);
          channel!.port1.start();
        });
        // Observe rejection even if postMessage throws before the await.
        void acknowledgment.catch(() => {});
        target.postMessage(offer, [producer, channel.port2]);
        const url = await interruptible(acknowledgment, deadline.signal);
        if (signal.aborted || deadline.signal.aborted) throw failure;
        if (
          input.workers.controller !== target ||
          registration.active !== target
        )
          throw platformError("retry_later");
        requireArchiveDeliveryWorker(input.base, {
          scope: registration.scope,
          scriptURL: target.scriptURL,
          state: target.state,
        });
        accepted = true;
        return url;
      } catch (error) {
        throw (
          failure ??
          (error instanceof ZodError
            ? platformError("invalid_input")
            : archiveIndexFailure(error))
        );
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        input.workers.removeEventListener("controllerchange", changed);
        if (message) channel?.port1.removeEventListener("message", message);
        channel?.port1.removeEventListener("messageerror", invalid);
        channel?.port1.close();
        channel?.port2.close();
        if (!accepted) producer.close();
        deadline.abort();
      }
    },
  };
}
