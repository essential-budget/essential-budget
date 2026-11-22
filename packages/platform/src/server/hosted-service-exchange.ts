import type { ImageMetadata } from "@essential-budget/core/images";
import { hostedUserToken } from "../hosted-user.js";
import { DomainError } from "@essential-budget/core/primitives";
import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import { hostedServiceConfiguration } from "./hosted-service-policy.js";
import { hostedCapacityUrl } from "./hosted-capacity-policy.js";
import {
  requireServiceDestination,
  requireAdmissionAuthDestination,
  requireResetAuthDestination,
  requireFunctionRuntimeDestination,
  serviceResponsePlan,
  serviceResponsePolicySchema,
  type ServiceResponsePolicy,
} from "./service-exchange-policy.js";

export type HostedServiceHttpEffects = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
};
export type HostedServiceRequest = {
  url: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  body?: string | Uint8Array<ArrayBuffer>;
  contentType?:
    "application/json" | "application/octet-stream" | ImageMetadata["mimeType"];
  immutableUpload?: true;
  userToken?: string;
  response: ServiceResponsePolicy;
};
/** Shared credential, deadline and response-body lifecycle for internal worker effects. */
export function createHostedServiceExchange(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const config = hostedServiceConfiguration(input);
  return {
    projectReference: config.projectReference,
    async send(
      request: HostedServiceRequest,
    ): Promise<{ status: number; body: unknown }> {
      const url = requireServiceDestination(
        config.projectReference,
        request.url,
      );
      const checked = serviceResponsePolicySchema.safeParse(request.response);
      if (!checked.success) throw new DomainError("invalid_input");
      const policy = checked.data;
      if (policy.kind === "function-runtime") {
        requireFunctionRuntimeDestination(
          config.projectReference,
          policy.service,
          request.method,
          url,
        );
        if (
          request.body !== undefined ||
          request.contentType !== undefined ||
          request.immutableUpload !== undefined
        )
          throw new DomainError("invalid_input");
      }
      if (request.method === "PUT" && policy.kind !== "auth-reset")
        throw new DomainError("invalid_input");
      if (policy.kind === "auth-reset" || policy.kind === "auth-health") {
        requireResetAuthDestination(
          config.projectReference,
          policy.kind,
          request.method,
          url,
        );
        if (
          request.immutableUpload !== undefined ||
          (policy.kind === "auth-health" &&
            (request.body !== undefined ||
              request.contentType !== undefined)) ||
          (policy.kind === "auth-reset" &&
            (typeof request.body !== "string" ||
              request.contentType !== "application/json"))
        )
          throw new DomainError("invalid_input");
      }
      if (policy.kind === "auth-administration") {
        requireAdmissionAuthDestination(
          config.projectReference,
          request.method,
          url,
        );
        if (
          request.immutableUpload !== undefined ||
          (request.method === "GET" &&
            (request.body !== undefined || request.contentType !== undefined))
        )
          throw new DomainError("invalid_input");
      }
      if (
        policy.kind === "database-metrics" &&
        (url !== hostedCapacityUrl(config.projectReference) ||
          request.method !== "GET" ||
          request.body !== undefined ||
          request.contentType !== undefined ||
          request.immutableUpload !== undefined)
      )
        throw new DomainError("invalid_input");
      const userToken =
        request.userToken === undefined
          ? undefined
          : hostedUserToken(request.userToken);
      if ((policy.kind === "user-authorization") !== (userToken !== undefined))
        throw new DomainError("invalid_input");
      const body =
        request.body instanceof Uint8Array
          ? new Uint8Array(request.body).buffer
          : request.body;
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
              method: request.method,
              headers: {
                ...(policy.kind === "database-metrics"
                  ? {
                      Authorization: `Basic ${btoa("username:" + config.secretKey)}`,
                      Accept: "text/plain;version=0.0.4",
                      "Cache-Control": "no-cache",
                    }
                  : {
                      apikey:
                        userToken === undefined && policy.kind !== "auth-health"
                          ? config.secretKey
                          : config.publishableKey,
                      ...(policy.kind === "auth-administration" ||
                      policy.kind === "auth-reset"
                        ? { Authorization: `Bearer ${config.secretKey}` }
                        : userToken === undefined
                          ? {}
                          : { Authorization: `Bearer ${userToken}` }),
                      ...(request.contentType === undefined
                        ? {}
                        : { "Content-Type": request.contentType }),
                      ...(request.immutableUpload === true
                        ? { "x-upsert": "false" }
                        : {}),
                      ...(policy.kind === "function-runtime"
                        ? {
                            "x-eb-runtime-nonce": policy.nonce,
                            "Cache-Control": "no-store",
                            Accept: "application/json",
                          }
                        : {}),
                    }),
              },
              ...(body === undefined ? {} : { body }),
              ...(policy.kind === "function-runtime"
                ? ({
                    cache: "no-store",
                    credentials: "omit",
                    referrerPolicy: "no-referrer",
                  } as const)
                : {}),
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
          (response.status >= 300 && response.status < 400)
        )
          throw new Error("unexpected response");
        const plan = serviceResponsePlan(
          policy,
          response.status,
          response.headers.get("content-type"),
        );
        const bytes = await boundedBody(
          response,
          plan.maximum,
          controller.signal,
        );
        if (plan.format === "empty")
          return { status: response.status, body: undefined };
        if (plan.format === "bytes")
          return { status: response.status, body: bytes };
        try {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          return {
            status: response.status,
            body: plan.format === "text" ? text : JSON.parse(text),
          };
        } finally {
          bytes.fill(0);
        }
      } catch {
        throw new DomainError("transport_outcome_unknown");
      } finally {
        clearTimeout(timer);
        controller.abort();
        signal.removeEventListener("abort", abort);
        if (responseForCleanup?.body && !responseForCleanup.body.locked)
          void responseForCleanup.body.cancel().catch(() => {});
      }
    },
  };
}
