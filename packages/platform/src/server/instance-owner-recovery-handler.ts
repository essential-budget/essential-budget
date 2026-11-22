import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { parseInstanceOwnerRecoveryRequest } from "@essential-budget/core/instance-owner-recovery";
import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import { requireServiceJson } from "./hosted-service-policy.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  admissionDatabaseFailure,
  admissionFailure,
} from "./instance-admission-policy.js";
import {
  ownerRecoveryConfiguration,
  ownerManagementRead,
  requireOwnerManagementStatus,
  requireOwnerManagementProject,
  ownerManagementServiceKey,
  ownerRecoveryDatabaseRequest,
  ownerRecoveryDatabaseResult,
  ownerRecoveryFailure,
} from "./instance-owner-recovery-policy.js";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Each operation proves supplied Management authority; no deployment secret is configured. */
export function createInstanceOwnerRecoveryHandler(
  input: unknown,
  effects: HostedServiceHttpEffects,
) {
  const configuration = ownerRecoveryConfiguration(input);
  const origin = hostedFileOrigin(configuration.projectReference);
  const captured = {
    fetch: effects.fetch.bind(effects),
    now: effects.now.bind(effects),
  };
  async function management(
    credential: unknown,
    operation: "project" | "keys",
    signal: AbortSignal,
  ): Promise<unknown> {
    const descriptor = ownerManagementRead(credential, operation);
    let responseForCleanup: Response | undefined;
    try {
      if (signal.aborted) throw new DomainError("cancelled");
      const response = await interruptible(
        captured
          .fetch(descriptor.url, {
            method: descriptor.method,
            headers: descriptor.headers,
            redirect: "error",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal,
          })
          .then((received) => {
            if (signal.aborted) void received.body?.cancel().catch(() => {});
            return received;
          }),
        signal,
      );
      responseForCleanup = response;
      if (
        response.redirected ||
        response.url !== descriptor.url ||
        (response.status >= 300 && response.status < 400)
      )
        throw new DomainError("capability_unavailable");
      requireOwnerManagementStatus(response.status);
      try {
        requireServiceJson(response.headers.get("content-type"));
      } catch {
        throw new DomainError("capability_unavailable");
      }
      const bytes = await boundedBody(response, 65536, signal);
      try {
        return JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
      } finally {
        bytes.fill(0);
      }
    } catch (error) {
      if (signal.aborted) throw new DomainError("cancelled");
      if (error instanceof DomainError) throw new DomainError(error.code);
      throw new DomainError("retry_later");
    } finally {
      if (responseForCleanup?.body && !responseForCleanup.body.locked)
        void responseForCleanup.body.cancel().catch(() => {});
    }
  }
  return async (request: Request): Promise<Response> => {
    const controller = new AbortController(),
      abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const timer = setTimeout(abort, configuration.timeoutMs);
    try {
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers });
      if (request.method !== "POST")
        return Response.json(
          admissionFailure(new DomainError("invalid_input")).body,
          { status: 405, headers },
        );
      requireServiceJson(request.headers.get("content-type"));
      let descriptor: ReturnType<typeof parseInstanceOwnerRecoveryRequest>;
      try {
        const bytes = await boundedBody(request, 16384, controller.signal);
        try {
          descriptor = parseInstanceOwnerRecoveryRequest(
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
            configuration.projectReference,
          );
        } finally {
          bytes.fill(0);
        }
      } catch {
        throw new DomainError(
          controller.signal.aborted ? "cancelled" : "invalid_input",
        );
      }
      const credential = {
        projectReference: descriptor.projectReference,
        managementToken: descriptor.managementToken,
      };
      requireOwnerManagementProject(
        await management(credential, "project", controller.signal),
        configuration.projectReference,
      );
      const secretKey = ownerManagementServiceKey(
        await management(credential, "keys", controller.signal),
      );
      const operation = ownerRecoveryDatabaseRequest(
        descriptor,
        configuration.projectReference,
      );
      if (controller.signal.aborted) throw new DomainError("cancelled");
      // The key proved by this request is the only elevated material available to the exchange.
      const exchange = createHostedServiceExchange(
        { ...configuration, secretKey },
        captured,
        controller.signal,
      );
      let reply: { status: number; body: unknown };
      try {
        reply = await exchange.send({
          url:
            origin +
            "/rest/v1/rpc/fn_instance_owner_recovery_" +
            operation.operation,
          method: "POST",
          body: JSON.stringify({ request: operation.request }),
          contentType: "application/json",
          response: { kind: "reset-database" },
        });
      } catch {
        throw new DomainError(
          operation.operation === "issue"
            ? "transport_outcome_unknown"
            : controller.signal.aborted
              ? "cancelled"
              : "retry_later",
        );
      }
      if (reply.status !== 200) {
        const failure = admissionDatabaseFailure(reply.status, reply.body);
        throw operation.operation !== "issue" &&
          failure.code === "transport_outcome_unknown"
          ? new DomainError("retry_later")
          : failure;
      }
      const result = ownerRecoveryDatabaseResult(
        descriptor,
        reply.body,
        configuration.projectReference,
      );
      return Response.json(result, { status: 200, headers });
    } catch (error) {
      const failure = ownerRecoveryFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
      controller.abort();
    }
  };
}

export async function unavailableInstanceOwnerRecoveryHandler(): Promise<Response> {
  const failure = admissionFailure(new DomainError("capability_unavailable"));
  return Response.json(failure.body, { status: failure.status, headers });
}
