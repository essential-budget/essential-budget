import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import {
  instanceMemberResetIntentSchema,
  instanceMemberResetOutcomeSchema,
  instanceMemberResetRecoverySchema,
  instanceMemberResetRedeemSchema,
  matchesInstanceMemberResetOutcome,
} from "@essential-budget/core/instance-member-reset";

const requestSchema = z.union([
  instanceMemberResetRedeemSchema,
  instanceMemberResetRecoverySchema,
]);
const reservationSchema = z.discriminatedUnion("dispatch", [
  z
    .strictObject({
      dispatch: z.literal(true),
      protocolVersion: z.literal(1),
      targetUserId: uuidSchema,
      attemptToken: uuidSchema,
      outcome: instanceMemberResetOutcomeSchema,
    })
    .refine((value) => value.outcome.state === "attempting"),
  z
    .strictObject({
      dispatch: z.literal(false),
      protocolVersion: z.literal(1),
      outcome: instanceMemberResetOutcomeSchema,
    })
    .refine((value) => value.outcome.state !== "absent"),
]);
/** Only an exactly exercised runtime is eligible; a version range is not a compatibility proof. */
const authHealthSchema = z.object({ version: z.literal("v2.198.0-rc.42") });
export function requireMemberResetRuntime(status: number, body: unknown): void {
  if (status !== 200 || !authHealthSchema.safeParse(body).success)
    throw new DomainError("capability_unavailable");
}
export function memberResetRequest(input: unknown) {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
/** The digest must be computed by the server from the transient capability. */
export function memberResetOriginal(requestInput: unknown, digest: unknown) {
  const request = memberResetRequest(requestInput);
  const parsed = instanceMemberResetIntentSchema.safeParse({
    resetId: request.resetId,
    requestId: request.requestId,
    tokenDigest: digest,
  });
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function memberResetOutcome(
  original: unknown,
  output: unknown,
  instanceId?: unknown,
) {
  const parsed = instanceMemberResetOutcomeSchema.safeParse(output);
  if (
    !parsed.success ||
    !matchesInstanceMemberResetOutcome(
      original,
      parsed.data,
      instanceId === undefined ? parsed.data.instanceId : instanceId,
    )
  )
    throw new DomainError("transport_outcome_unknown");
  return parsed.data;
}
export function memberResetReservation(original: unknown, output: unknown) {
  const parsed = reservationSchema.safeParse(output);
  if (!parsed.success) throw new DomainError("transport_outcome_unknown");
  memberResetOutcome(original, parsed.data.outcome);
  return parsed.data;
}
/** Contains a transient password and reserved marker; never persist or return this object. */
export function memberResetAuthUpdate(
  requestInput: unknown,
  reservationInput: unknown,
) {
  const request = instanceMemberResetRedeemSchema.safeParse(requestInput);
  const reservation = reservationSchema.safeParse(reservationInput);
  if (
    !request.success ||
    !reservation.success ||
    !reservation.data.dispatch ||
    request.data.resetId !== reservation.data.outcome.resetId ||
    request.data.requestId !== reservation.data.outcome.requestId
  )
    throw new DomainError("transport_outcome_unknown");
  return {
    password: request.data.password,
    app_metadata: {
      eb_instance_member_reset: {
        resetId: request.data.resetId,
        requestId: request.data.requestId,
        attemptToken: reservation.data.attemptToken,
      },
    },
  };
}
