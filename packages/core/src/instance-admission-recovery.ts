import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceAdmissionReceiptSchema,
  parseInstanceAdmissionRequest,
} from "./instance-admission.js";

const fields = {
  version: z.literal(1),
  connectionId: uuidSchema,
  projectReference: hostedConnectionSchema.shape.projectReference,
  requestId: uuidSchema,
  invitationId: uuidSchema,
  tokenDigest: z.string().regex(/^[a-f0-9]{64}$/),
};
/** Original recovery intent contains neither a bearer capability nor a password. */
export const instanceAdmissionIntentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...fields,
    kind: z.literal("create-account"),
    email: z
      .email()
      .max(254)
      .refine((value) => value === value.toLowerCase()),
  }),
  z.strictObject({
    ...fields,
    kind: z.literal("existing-account"),
    userId: uuidSchema,
  }),
]);
export type InstanceAdmissionIntent = z.infer<
  typeof instanceAdmissionIntentSchema
>;

export function parseInstanceAdmissionIntent(input: unknown) {
  const parsed = instanceAdmissionIntentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}

export function instanceAdmissionIntent(
  requestInput: unknown,
  connectionInput: unknown,
  tokenDigest: unknown,
  userId: unknown,
) {
  const request = parseInstanceAdmissionRequest(requestInput);
  const connection = hostedConnectionSchema.safeParse(connectionInput);
  if (
    !connection.success ||
    (request.kind === "create-account" && userId !== null)
  )
    throw new DomainError("invalid_input");
  return parseInstanceAdmissionIntent({
    version: 1,
    connectionId: connection.data.id,
    projectReference: connection.data.projectReference,
    requestId: request.requestId,
    invitationId: request.invitationId,
    tokenDigest,
    kind: request.kind,
    ...(request.kind === "create-account"
      ? { email: request.email }
      : { userId }),
  });
}

export function sameInstanceAdmissionIntent(left: unknown, right: unknown) {
  const first = instanceAdmissionIntentSchema.safeParse(left);
  const second = instanceAdmissionIntentSchema.safeParse(right);
  // Parsing produces canonical property order; strict schemas reject extra material.
  return (
    first.success &&
    second.success &&
    JSON.stringify(first.data) === JSON.stringify(second.data)
  );
}

/** Re-entry restores the exact original request; a password is transient and is never a reset. */
export function instanceAdmissionRecoveryRequest(
  intentInput: unknown,
  material: unknown,
  tokenDigest: unknown,
) {
  const intent = parseInstanceAdmissionIntent(intentInput);
  const input = z
    .strictObject({
      token: z.string(),
      ...(intent.kind === "create-account" ? { password: z.string() } : {}),
    })
    .safeParse(material);
  if (!input.success || tokenDigest !== intent.tokenDigest)
    throw new DomainError("invalid_input");
  return parseInstanceAdmissionRequest({
    command: "instance-invitation.join",
    requestId: intent.requestId,
    invitationId: intent.invitationId,
    kind: intent.kind,
    ...(intent.kind === "create-account" ? { email: intent.email } : {}),
    ...input.data,
  });
}

/** A historical receipt still requires fresh bootstrap before exposing current membership. */
export function matchesPublicInstanceAdmissionReceipt(
  intentInput: unknown,
  receiptInput: unknown,
) {
  const intent = instanceAdmissionIntentSchema.safeParse(intentInput);
  const receipt = instanceAdmissionReceiptSchema.safeParse(receiptInput);
  return (
    intent.success &&
    receipt.success &&
    intent.data.requestId === receipt.data.requestId &&
    intent.data.invitationId === receipt.data.invitationId &&
    (intent.data.kind === "create-account" ||
      intent.data.userId === receipt.data.actorId)
  );
}
