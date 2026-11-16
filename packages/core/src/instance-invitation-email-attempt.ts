import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import {
  instanceInvitationEmailIntentSchema,
  instanceInvitationEmailReceiptSchema,
  matchesInstanceInvitationEmailReceipt,
} from "./instance-invitation-email.js";
import { instanceAdmissionIdentitySchema } from "./instance-admission.js";
import { instanceInvitationItemSchema } from "./instance-invitations.js";
import { instanceInvitationLifecycle } from "./instance-invitation-state.js";

export const INSTANCE_INVITATION_EMAIL_ATTEMPT_MS = 30_000;

/** Service-only authority comes from the gateway-authenticated self read, never the public body. */
export const instanceInvitationEmailReserveSchema = z.strictObject({
  command: z.literal("instance-invitation.email-reserve"),
  intent: instanceInvitationEmailIntentSchema,
  actorId: uuidSchema,
  instanceId: uuidSchema,
  sessionId: uuidSchema,
});
export type InstanceInvitationEmailReserve = z.infer<
  typeof instanceInvitationEmailReserveSchema
>;

export const instanceInvitationEmailAttemptSchema = z.discriminatedUnion(
  "dispatch",
  [
    z.strictObject({
      dispatch: z.literal(false),
      receipt: instanceInvitationEmailReceiptSchema,
    }),
    z
      .strictObject({
        dispatch: z.literal(true),
        attemptToken: uuidSchema,
        receipt: instanceInvitationEmailReceiptSchema,
        invitation: instanceInvitationItemSchema,
      })
      .refine(
        ({ receipt, invitation }) =>
          receipt.state === "attempting" &&
          receipt.invitationId === invitation.id &&
          receipt.expectedVersion === invitation.version &&
          instanceInvitationLifecycle(invitation, receipt.attemptedAt) ===
            "pending",
      ),
  ],
);
export type InstanceInvitationEmailAttempt = z.infer<
  typeof instanceInvitationEmailAttemptSchema
>;

/** Completing an existing attempt records an external fact, never permission for another send. */
export const instanceInvitationEmailFinishSchema = z.strictObject({
  command: z.literal("instance-invitation.email-finish"),
  requestId: uuidSchema,
  actorId: uuidSchema,
  instanceId: uuidSchema,
  attemptToken: uuidSchema,
  state: z.enum(["accepted", "rejected", "unknown"]),
});
export type InstanceInvitationEmailFinish = z.infer<
  typeof instanceInvitationEmailFinishSchema
>;

export function instanceInvitationEmailReserve(
  intentInput: unknown,
  identityInput: unknown,
) {
  const intent = instanceInvitationEmailIntentSchema.safeParse(intentInput),
    identity = instanceAdmissionIdentitySchema.safeParse(identityInput);
  if (!intent.success || !identity.success)
    throw new DomainError("invalid_input");
  return Object.freeze({
    command: "instance-invitation.email-reserve" as const,
    intent: Object.freeze(intent.data),
    actorId: identity.data.actorId,
    instanceId: identity.data.instanceId,
    sessionId: identity.data.sessionId,
  });
}

export function matchesInstanceInvitationEmailAttempt(
  input: unknown,
  output: unknown,
) {
  const command = instanceInvitationEmailReserveSchema.safeParse(input),
    result = instanceInvitationEmailAttemptSchema.safeParse(output);
  return (
    command.success &&
    result.success &&
    matchesInstanceInvitationEmailReceipt(
      command.data.intent,
      result.data.receipt,
      command.data.actorId,
      command.data.instanceId,
    )
  );
}

/** Only the just-created permit can complete this attempt; a recovered receipt contains no permit. */
export function instanceInvitationEmailFinish(
  input: unknown,
  output: unknown,
  stateInput: unknown,
) {
  if (!matchesInstanceInvitationEmailAttempt(input, output))
    throw new DomainError("invalid_input");
  const result = instanceInvitationEmailAttemptSchema.parse(output);
  if (!result.dispatch) throw new DomainError("invalid_input");
  const parsed = instanceInvitationEmailFinishSchema.safeParse({
    command: "instance-invitation.email-finish",
    requestId: result.receipt.requestId,
    actorId: result.receipt.actorId,
    instanceId: result.receipt.instanceId,
    attemptToken: result.attemptToken,
    state: stateInput,
  });
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}
