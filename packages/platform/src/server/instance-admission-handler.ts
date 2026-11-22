import {
  instanceAdmissionCommand,
  instanceAdmissionIdentitySchema,
  instanceAdmissionReceiptSchema,
  instanceEnrollmentCommand,
  instanceEnrollmentResultSchema,
  matchesInstanceAdmission,
  matchesInstanceEnrollment,
  parseInstanceAdmissionRequest,
  type InstanceAdmissionCommand,
  type InstanceAdmissionRequest,
  type InstanceEnrollmentResult,
} from "@essential-budget/core/instance-admission";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { boundedBody } from "../response-body.js";
import { instanceInvitationTokenDigest } from "../instance-invitation-digest.js";
import { imageUserAuthorization } from "./image-handler-policy.js";
import { fileHttpFailure } from "./hosted-file-policy.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  admissionAuthAbsent,
  admissionAuthCreation,
  admissionAuthFailure,
  admissionDatabaseFailure,
  admissionFailure,
  matchesAdmissionAuth,
} from "./instance-admission-policy.js";
const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
/** A bounded privileged bridge. Only the final SQL transaction may grant membership. */
export function createInstanceAdmissionHandler(
  input: unknown,
  effects: HostedServiceHttpEffects,
) {
  const configuration = hostedServiceConfiguration(input),
    origin = hostedFileOrigin(configuration.projectReference);
  const captured = {
    fetch: effects.fetch.bind(effects),
    now: effects.now.bind(effects),
  };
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
      let descriptor: InstanceAdmissionRequest;
      try {
        const bytes = await boundedBody(request, 16384, controller.signal);
        try {
          descriptor = parseInstanceAdmissionRequest(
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
      const tokenDigest = instanceInvitationTokenDigest(descriptor.token);
      const exchange = createHostedServiceExchange(
        configuration,
        captured,
        controller.signal,
      );
      async function database(
        name: "fn_instance_invitation_enroll" | "fn_instance_invitation_admit",
        body: unknown,
      ): Promise<unknown> {
        const reply = await exchange.send({
          url: origin + "/rest/v1/rpc/" + name,
          method: "POST",
          body: JSON.stringify({ request: body }),
          contentType: "application/json",
          response: { kind: "admission-database" },
        });
        if (reply.status !== 200)
          throw admissionDatabaseFailure(reply.status, reply.body);
        return reply.body;
      }
      async function readAuth(
        enrollment: InstanceEnrollmentResult,
      ): Promise<boolean> {
        const reply = await exchange.send({
          url: origin + "/auth/v1/admin/users/" + enrollment.userId,
          method: "GET",
          response: { kind: "auth-administration" },
        });
        if (admissionAuthAbsent(reply.status, reply.body)) return false;
        if (reply.status !== 200)
          throw admissionAuthFailure(reply.status, reply.body);
        if (!matchesAdmissionAuth(enrollment, reply.body))
          throw new DomainError("transport_outcome_unknown");
        return true;
      }
      let command: InstanceAdmissionCommand;
      if (descriptor.kind === "create-account") {
        const intent = instanceEnrollmentCommand(descriptor, tokenDigest),
          raw = await database("fn_instance_invitation_enroll", intent);
        const parsed = instanceEnrollmentResultSchema.safeParse(raw);
        if (!parsed.success || !matchesInstanceEnrollment(intent, parsed.data))
          throw new DomainError("transport_outcome_unknown");
        const enrollment = parsed.data;
        if (!(await readAuth(enrollment))) {
          let creationFailure: unknown;
          let created = false;
          try {
            const reply = await exchange.send({
              url: origin + "/auth/v1/admin/users",
              method: "POST",
              body: JSON.stringify(
                admissionAuthCreation(descriptor, enrollment),
              ),
              contentType: "application/json",
              response: { kind: "auth-administration" },
            });
            if (reply.status !== 200)
              throw admissionAuthFailure(reply.status, reply.body);
            if (!matchesAdmissionAuth(enrollment, reply.body))
              throw new DomainError("transport_outcome_unknown");
            created = true;
          } catch (error) {
            creationFailure = error;
          }
          // One exact-ID reconciliation is allowed. A missing result never triggers another create here.
          if (!created && !(await readAuth(enrollment))) throw creationFailure;
        }
        command = instanceAdmissionCommand(descriptor, tokenDigest, {
          kind: "enrolled",
          enrollment,
        });
      } else {
        const token = imageUserAuthorization(
          request.headers.get("authorization"),
        );
        const reply = await exchange.send({
          url: origin + "/rest/v1/rpc/fn_instance_admission_identity",
          method: "POST",
          userToken: token,
          body: JSON.stringify({ request: {} }),
          contentType: "application/json",
          response: { kind: "user-authorization" },
        });
        if (reply.status !== 200)
          throw fileHttpFailure(reply.status, reply.body, false, "user");
        const identity = instanceAdmissionIdentitySchema.safeParse(reply.body);
        if (!identity.success)
          throw new DomainError("transport_outcome_unknown");
        command = instanceAdmissionCommand(descriptor, tokenDigest, {
          kind: "authenticated",
          identity: identity.data,
        });
      }
      const raw = await database("fn_instance_invitation_admit", command),
        receipt = instanceAdmissionReceiptSchema.safeParse(raw);
      if (!receipt.success || !matchesInstanceAdmission(command, receipt.data))
        throw new DomainError("transport_outcome_unknown");
      return Response.json(receipt.data, { status: 200, headers });
    } catch (error) {
      const failure = admissionFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
      controller.abort();
    }
  };
}
export async function unavailableInstanceAdmissionHandler(): Promise<Response> {
  const failure = admissionFailure(new DomainError("capability_unavailable"));
  return Response.json(failure.body, { status: failure.status, headers });
}
