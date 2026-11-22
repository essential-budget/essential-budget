import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { parseInstanceEmailConfigurationOperation } from "@essential-budget/core/instance-email-configuration";
import { boundedBody } from "../response-body.js";
import { imageUserAuthorization } from "./image-handler-policy.js";
import { fileHttpFailure } from "./hosted-file-policy.js";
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
  emailRuntimeConfiguration,
  emailConfigurationDatabaseRequest,
  emailConfigurationStatus,
  emailConfigurationReceipt,
  emailConfigurationOriginal,
} from "./instance-email-configuration-policy.js";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
/** Credentials exist only within one explicit request; recovery reads never dispatch writes. */
export function createInstanceEmailConfigurationHandler(
  input: unknown,
  effects: HostedServiceHttpEffects,
) {
  const runtime = emailRuntimeConfiguration(input),
    origin = hostedFileOrigin(runtime.service.projectReference);
  const captured = {
    fetch: effects.fetch.bind(effects),
    now: effects.now.bind(effects),
  };
  return async (request: Request): Promise<Response> => {
    const controller = new AbortController(),
      abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const timer = setTimeout(abort, 30000);
    try {
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers });
      if (request.method !== "POST")
        return Response.json(
          admissionFailure(new DomainError("invalid_input")).body,
          { status: 405, headers },
        );
      requireServiceJson(request.headers.get("content-type"));
      const userToken = imageUserAuthorization(
        request.headers.get("authorization"),
      );
      let operation;
      try {
        const bytes = await boundedBody(request, 32768, controller.signal);
        try {
          operation = parseInstanceEmailConfigurationOperation(
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
          );
        } finally {
          bytes.fill(0);
        }
      } catch {
        throw new DomainError(
          controller.signal.aborted ? "cancelled" : "invalid_input",
        );
      }
      const exchange = createHostedServiceExchange(
        runtime.service,
        captured,
        controller.signal,
      );
      async function userRead(name: string, input: unknown) {
        const result = await exchange.send({
          url: origin + "/rest/v1/rpc/" + name,
          method: "POST",
          userToken,
          body: JSON.stringify({ request: input }),
          contentType: "application/json",
          response: { kind: "user-authorization" },
        });
        if (result.status !== 200)
          throw fileHttpFailure(result.status, result.body, false, "user");
        return result.body;
      }
      // These reads share no dependency. SQL repeats current authority with the write.
      const [identity, value] = await Promise.all([
        userRead("fn_instance_admission_identity", {}),
        operation.command === "instance-email.read"
          ? userRead("fn_instance_email_configuration_read", operation.intent)
          : userRead("fn_instance_email_configuration_status", {}),
      ]);
      if (operation.command === "instance-email.read")
        return Response.json(
          emailConfigurationOriginal(operation.intent, value, identity),
          { status: 200, headers },
        );
      const current = emailConfigurationStatus(value, identity, runtime);
      if (operation.command === "instance-email.status")
        return Response.json(current, { status: 200, headers });
      // An exact historical retry may precede the current version. Only SQL decides replay/conflict.
      const command = emailConfigurationDatabaseRequest(operation, identity);
      const ready = await exchange.send({
        url: origin + "/rest/v1/rpc/fn_secret_service_ready",
        method: "POST",
        body: "{}",
        contentType: "application/json",
        response: { kind: "configuration-database" },
      });
      if (ready.status !== 200)
        throw admissionDatabaseFailure(ready.status, ready.body);
      if (ready.body !== true) throw new DomainError("capability_unavailable");
      const reply = await exchange.send({
        url: origin + "/rest/v1/rpc/fn_instance_email_configuration_set",
        method: "POST",
        body: JSON.stringify({ request: command }),
        contentType: "application/json",
        response: { kind: "configuration-database" },
      });
      if (reply.status !== 200)
        throw admissionDatabaseFailure(reply.status, reply.body);
      return Response.json(
        emailConfigurationReceipt(operation, reply.body, identity),
        { status: 200, headers },
      );
    } catch (error) {
      const failure = admissionFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      clearTimeout(timer);
      controller.abort();
      request.signal.removeEventListener("abort", abort);
    }
  };
}
export async function unavailableInstanceEmailConfigurationHandler(
  request: Request,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  const failure = admissionFailure(new DomainError("capability_unavailable"));
  return Response.json(failure.body, { status: failure.status, headers });
}
