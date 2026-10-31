import { DomainError } from "@essential-budget/core/primitives";
import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  jobDispatchDestination,
  jobDispatchRequest,
  type JobDispatchOperation,
} from "./job-dispatch-policy.js";
import type { JobDispatchPorts } from "./job-dispatch.js";

export type JobHttpEffects = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
};
export function createHostedJobTransport(
  input: unknown,
  effects: JobHttpEffects,
  signal: AbortSignal,
): JobDispatchPorts {
  const config = hostedServiceConfiguration(input);
  async function rpc(
    operation: JobDispatchOperation,
    input: unknown,
  ): Promise<unknown> {
    const url = jobDispatchDestination(config.projectReference, operation);
    const body = JSON.stringify(jobDispatchRequest(operation, input));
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
          .fetch(url, {
            method: "POST",
            headers: {
              apikey: config.secretKey,
              "Content-Type": "application/json",
            },
            body,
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
        response.url !== url ||
        response.status !== 200
      )
        throw new Error("unexpected response");
      requireServiceJson(response.headers.get("content-type"));
      const bytes = await boundedBody(response, 16384, controller.signal);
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
  }
  return {
    claim: () => rpc("claim", {}),
    run: (request) => rpc("run", request),
    yield: (request) => rpc("yield", request),
  };
}
