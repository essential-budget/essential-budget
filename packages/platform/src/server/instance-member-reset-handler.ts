import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { boundedBody } from "../response-body.js";
import { instanceInvitationTokenDigest } from "../instance-invitation-digest.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  admissionDatabaseFailure,
  admissionFailure,
} from "./instance-admission-policy.js";
import {
  memberResetRequest,
  memberResetOriginal,
  memberResetOutcome,
  memberResetReservation,
  memberResetAuthUpdate,
  requireMemberResetRuntime,
} from "./instance-member-reset-policy.js";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
type Operation = "reserve" | "read" | "refuse";
/** Only a winning original may dispatch Auth once; recovery is strictly read-only. */
export function createInstanceMemberResetHandler(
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
      let descriptor: ReturnType<typeof memberResetRequest>;
      try {
        const bytes = await boundedBody(request, 16384, controller.signal);
        try {
          descriptor = memberResetRequest(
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
      const original = memberResetOriginal(
        descriptor,
        instanceInvitationTokenDigest(descriptor.token),
      );
      async function database(
        operation: Operation,
        signal: AbortSignal,
      ): Promise<unknown> {
        const exchange = createHostedServiceExchange(
          configuration,
          captured,
          signal,
        );
        const reply = await exchange.send({
          url: origin + "/rest/v1/rpc/fn_instance_member_reset_" + operation,
          method: "POST",
          body: JSON.stringify({ request: original }),
          contentType: "application/json",
          response: { kind: "reset-database" },
        });
        if (reply.status !== 200)
          throw admissionDatabaseFailure(reply.status, reply.body);
        return reply.body;
      }
      const current = memberResetOutcome(
        original,
        await database("read", controller.signal),
      );
      if (
        descriptor.command === "instance-member-reset.recover" ||
        current.state !== "absent"
      )
        return Response.json(current, { status: 200, headers });
      const exchange = createHostedServiceExchange(
        configuration,
        captured,
        controller.signal,
      );
      const health = await exchange.send({
        url: origin + "/auth/v1/health",
        method: "GET",
        response: { kind: "auth-health" },
      });
      requireMemberResetRuntime(health.status, health.body);
      const reservation = memberResetReservation(
        original,
        await database("reserve", controller.signal),
      );
      memberResetOutcome(original, reservation.outcome, current.instanceId);
      if (!reservation.dispatch)
        return Response.json(reservation.outcome, { status: 200, headers });
      try {
        await exchange.send({
          url: origin + "/auth/v1/admin/users/" + reservation.targetUserId,
          method: "PUT",
          body: JSON.stringify(memberResetAuthUpdate(descriptor, reservation)),
          contentType: "application/json",
          response: { kind: "auth-reset" },
        });
      } catch {
        // Transport failure is uncertain until the database serializes terminal settlement.
      }
      // Once the permit is owned, client cancellation must not cancel its bounded finalization.
      // Process interruption still requires the separate service-authorized refusal RPC.
      const finalization = new AbortController();
      try {
        const result = memberResetOutcome(
          original,
          await database("refuse", finalization.signal),
          current.instanceId,
        );
        if (result.state !== "committed" && result.state !== "refused")
          throw new DomainError("transport_outcome_unknown");
        return Response.json(result, { status: 200, headers });
      } catch {
        throw new DomainError("transport_outcome_unknown");
      } finally {
        finalization.abort();
      }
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
export async function unavailableInstanceMemberResetHandler(): Promise<Response> {
  const failure = admissionFailure(new DomainError("capability_unavailable"));
  return Response.json(failure.body, { status: failure.status, headers });
}
