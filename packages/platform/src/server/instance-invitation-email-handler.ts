import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { instanceAdmissionIdentitySchema } from "@essential-budget/core/instance-admission";
import {
  parseInstanceInvitationEmailRequest,
  instanceInvitationEmailIntent,
  instanceInvitationEmailMessage,
} from "@essential-budget/core/instance-invitation-email";
import {
  INSTANCE_INVITATION_EMAIL_ATTEMPT_MS,
  instanceInvitationEmailReserve,
  instanceInvitationEmailAttemptSchema,
  matchesInstanceInvitationEmailAttempt,
  instanceInvitationEmailFinish,
} from "@essential-budget/core/instance-invitation-email-attempt";
import { boundedBody } from "../response-body.js";
import { instanceInvitationTokenDigest } from "../instance-invitation-digest.js";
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
import { invitationEmailCompletedReceipt } from "./instance-invitation-email-policy.js";
import {
  emailRuntimeConfiguration,
  emailConfigurationUseRequest,
  emailConfigurationForDelivery,
} from "./instance-email-configuration-policy.js";
import { createResendEmailProvider } from "./email-resend.js";
import {
  createSmtpEmailProvider,
  type SmtpEmailEffects,
} from "./email-smtp.js";
import type { EmailOutcome } from "./email-provider-policy.js";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export function createInstanceInvitationEmailHandler(
  input: unknown,
  effects: HostedServiceHttpEffects & { smtp?: SmtpEmailEffects },
) {
  const configuration = emailRuntimeConfiguration(input),
    origin = hostedFileOrigin(configuration.service.projectReference);
  const captured = {
    fetch: effects.fetch.bind(effects),
    now: effects.now.bind(effects),
  };
  const smtpEffects = effects.smtp;
  const smtp =
    smtpEffects === undefined
      ? undefined
      : {
          resolve: smtpEffects.resolve.bind(smtpEffects),
          createTransport: smtpEffects.createTransport.bind(smtpEffects),
        };
  return async (request: Request): Promise<Response> => {
    const controller = new AbortController(),
      abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const timer = setTimeout(abort, INSTANCE_INVITATION_EMAIL_ATTEMPT_MS);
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
      let descriptor;
      try {
        const bytes = await boundedBody(request, 16384, controller.signal);
        try {
          descriptor = parseInstanceInvitationEmailRequest(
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
      const intent = instanceInvitationEmailIntent(
        descriptor,
        instanceInvitationTokenDigest(descriptor.token),
      );
      const exchange = createHostedServiceExchange(
        configuration.service,
        captured,
        controller.signal,
      );
      const identityReply = await exchange.send({
        url: origin + "/rest/v1/rpc/fn_instance_admission_identity",
        method: "POST",
        userToken,
        body: JSON.stringify({ request: {} }),
        contentType: "application/json",
        response: { kind: "user-authorization" },
      });
      if (identityReply.status !== 200)
        throw fileHttpFailure(
          identityReply.status,
          identityReply.body,
          false,
          "user",
        );
      const identity = instanceAdmissionIdentitySchema.safeParse(
        identityReply.body,
      );
      if (!identity.success) throw new DomainError("transport_outcome_unknown");
      const command = instanceInvitationEmailReserve(intent, identity.data);
      const reserveReply = await exchange.send({
        url: origin + "/rest/v1/rpc/fn_instance_invitation_email_reserve",
        method: "POST",
        body: JSON.stringify({ request: command }),
        contentType: "application/json",
        response: { kind: "admission-database" },
      });
      if (reserveReply.status !== 200)
        throw admissionDatabaseFailure(reserveReply.status, reserveReply.body);
      const attempt = instanceInvitationEmailAttemptSchema.safeParse(
        reserveReply.body,
      );
      if (
        !attempt.success ||
        !matchesInstanceInvitationEmailAttempt(command, attempt.data)
      )
        throw new DomainError("transport_outcome_unknown");
      if (!attempt.data.dispatch)
        return Response.json(attempt.data.receipt, { status: 200, headers });
      let outcome: EmailOutcome = "rejected",
        started = false;
      try {
        const ready = await exchange.send({
          url: origin + "/rest/v1/rpc/fn_secret_service_ready",
          method: "POST",
          body: "{}",
          contentType: "application/json",
          response: { kind: "configuration-database" },
        });
        if (ready.status !== 200 || ready.body !== true)
          throw new DomainError("capability_unavailable");
        const settings = await exchange.send({
          url: origin + "/rest/v1/rpc/fn_instance_email_configuration_use",
          method: "POST",
          body: JSON.stringify({
            request: emailConfigurationUseRequest(command, attempt.data),
          }),
          contentType: "application/json",
          response: { kind: "configuration-database" },
        });
        if (settings.status !== 200)
          throw admissionDatabaseFailure(settings.status, settings.body);
        const selected = emailConfigurationForDelivery(
          settings.body,
          configuration,
        );
        const provider =
          selected.provider.provider === "resend"
            ? createResendEmailProvider(selected.provider, captured)
            : createSmtpEmailProvider(selected.provider, smtp);
        const message = instanceInvitationEmailMessage(descriptor, {
          connection: selected.connection,
          appOrigin: selected.appOrigin,
          invitation: attempt.data.invitation,
          now: new Date(captured.now()).toISOString(),
        });
        if (!controller.signal.aborted) {
          started = true;
          outcome = await provider.send(
            {
              ...message,
              instanceId: command.instanceId,
              actorId: command.actorId,
              requestId: command.intent.requestId,
            },
            controller.signal,
          );
        }
      } catch {
        outcome = started ? "unknown" : "rejected";
      }
      // Persist the original external fact even when the browser has disconnected. This never sends again.
      const completion = new AbortController();
      try {
        const finish = instanceInvitationEmailFinish(
          command,
          attempt.data,
          outcome,
        );
        const finishReply = await createHostedServiceExchange(
          configuration.service,
          captured,
          completion.signal,
        ).send({
          url: origin + "/rest/v1/rpc/fn_instance_invitation_email_finish",
          method: "POST",
          body: JSON.stringify({ request: finish }),
          contentType: "application/json",
          response: { kind: "admission-database" },
        });
        if (finishReply.status !== 200)
          throw new DomainError("transport_outcome_unknown");
        const receipt = invitationEmailCompletedReceipt(
          command,
          attempt.data,
          outcome,
          finishReply.body,
        );
        return Response.json(receipt, { status: 200, headers });
      } finally {
        completion.abort();
      }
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
export async function unavailableInstanceInvitationEmailHandler(
  request: Request,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  const failure = admissionFailure(new DomainError("capability_unavailable"));
  return Response.json(failure.body, { status: failure.status, headers });
}
