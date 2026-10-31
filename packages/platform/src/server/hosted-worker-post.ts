import { DomainError } from "@essential-budget/core/primitives";
import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  workerPostRequest,
  type WorkerPostOperation,
} from "./worker-post-policy.js";

export type WorkerHttpEffects = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
};
export function createHostedWorkerPost(
  input: unknown,
  effects: WorkerHttpEffects,
  signal: AbortSignal,
) {
  const config = hostedServiceConfiguration(input);
  return async (
    operation: WorkerPostOperation,
    input: unknown,
  ): Promise<unknown> => {
    const request = workerPostRequest(
      config.projectReference,
      operation,
      input,
    );
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(abort, config.timeoutMs);
    let responseForCleanup: Response | undefined;
    try {
      if (controller.signal.aborted) throw new Error("interrupted");
      const response = await interruptible(
        effects
          .fetch(request.url, {
            method: "POST",
            headers: {
              apikey: config.secretKey,
              "Content-Type": "application/json",
            },
            body: request.body,
            redirect: "error",
            signal: controller.signal,
          })
          .then((received) => {
            if (controller.signal.aborted)
              void received.body?.cancel().catch(() => {});
            return received;
          }),
        controller.signal,
      );
      responseForCleanup = response;
      if (
        response.redirected ||
        response.url !== request.url ||
        response.status !== request.status
      )
        throw new Error("unexpected response");
      if (request.format === "json")
        requireServiceJson(response.headers.get("content-type"));
      const bytes = await boundedBody(
        response,
        request.responseBytes,
        controller.signal,
      );
      if (request.format === "empty") return undefined;
      return JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      throw new DomainError("transport_outcome_unknown");
    } finally {
      clearTimeout(timer);
      controller.abort();
      signal.removeEventListener("abort", abort);
      if (responseForCleanup?.body && !responseForCleanup.body.locked)
        void responseForCleanup.body.cancel().catch(() => {});
    }
  };
}
