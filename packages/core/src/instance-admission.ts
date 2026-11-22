import { z } from "zod";
import {
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { instanceInvitationTokenSchema } from "./instance-invitation-token.js";
import { passwordSignInSchema } from "./hosted-connection.js";

const canonicalEmailSchema = z
  .email()
  .max(254)
  .refine((value) => value === value.trim().toLowerCase());
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const publicFields = {
  command: z.literal("instance-invitation.join"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  token: instanceInvitationTokenSchema,
};
/** Transient input only: never persist this shape or include its parse errors as causes. */
export const instanceAdmissionRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...publicFields,
    kind: z.literal("create-account"),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: passwordSignInSchema.shape.password,
  }),
  z.strictObject({ ...publicFields, kind: z.literal("existing-account") }),
]);
export type InstanceAdmissionRequest = z.infer<
  typeof instanceAdmissionRequestSchema
>;

export const instanceEnrollmentCommandSchema = z.strictObject({
  command: z.literal("instance-invitation.enroll"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  tokenDigest: digestSchema,
  email: canonicalEmailSchema,
});
export type InstanceEnrollmentCommand = z.infer<
  typeof instanceEnrollmentCommandSchema
>;
export const instanceEnrollmentResultSchema = z.strictObject({
  command: z.literal("instance-invitation.enroll"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  instanceId: uuidSchema,
  userId: uuidSchema.refine((value) => value[14] === "4"),
  email: canonicalEmailSchema,
  createdAt: instantSchema,
});
export type InstanceEnrollmentResult = z.infer<
  typeof instanceEnrollmentResultSchema
>;

/** A gateway-authenticated self read; this identity is never accepted from the public request body. */
export const instanceAdmissionIdentitySchema = z.strictObject({
  actorId: uuidSchema,
  sessionId: uuidSchema,
  instanceId: uuidSchema,
  email: canonicalEmailSchema,
});
export type InstanceAdmissionIdentity = z.infer<
  typeof instanceAdmissionIdentitySchema
>;
const proofSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("enrolled") }),
  z.strictObject({ kind: z.literal("authenticated"), sessionId: uuidSchema }),
]);
/** Service-only intent. SQL independently checks the enrollment or current session and the capability. */
export const instanceAdmissionCommandSchema = z.strictObject({
  command: z.literal("instance-invitation.admit"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  tokenDigest: digestSchema,
  instanceId: uuidSchema,
  actorId: uuidSchema,
  proof: proofSchema,
});
export type InstanceAdmissionCommand = z.infer<
  typeof instanceAdmissionCommandSchema
>;
export const instanceAdmissionReceiptSchema = z.strictObject({
  command: z.literal("instance-invitation.admit"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  instanceId: uuidSchema,
  actorId: uuidSchema,
  invitationVersion: versionSchema.refine((value) => value >= 2),
  scopeRevision: versionSchema,
  acceptedAt: instantSchema,
  membershipCreated: z.boolean(),
});
export type InstanceAdmissionReceipt = z.infer<
  typeof instanceAdmissionReceiptSchema
>;
const authoritySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("enrolled"),
    enrollment: instanceEnrollmentResultSchema,
  }),
  z.strictObject({
    kind: z.literal("authenticated"),
    identity: instanceAdmissionIdentitySchema,
  }),
]);

export function parseInstanceAdmissionRequest(input: unknown) {
  const parsed = instanceAdmissionRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}
export function instanceEnrollmentCommand(
  input: unknown,
  tokenDigest: unknown,
) {
  const request = parseInstanceAdmissionRequest(input);
  if (request.kind !== "create-account") throw new DomainError("invalid_input");
  const parsed = instanceEnrollmentCommandSchema.safeParse({
    command: "instance-invitation.enroll",
    requestId: request.requestId,
    invitationId: request.invitationId,
    tokenDigest,
    email: request.email,
  });
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}
export function matchesInstanceEnrollment(
  commandInput: unknown,
  resultInput: unknown,
) {
  const command = instanceEnrollmentCommandSchema.safeParse(commandInput);
  const result = instanceEnrollmentResultSchema.safeParse(resultInput);
  return (
    command.success &&
    result.success &&
    command.data.requestId === result.data.requestId &&
    command.data.invitationId === result.data.invitationId &&
    command.data.email === result.data.email
  );
}
export function instanceAdmissionCommand(
  input: unknown,
  tokenDigest: unknown,
  authorityInput: unknown,
) {
  const request = parseInstanceAdmissionRequest(input);
  const parsed = authoritySchema.safeParse(authorityInput);
  if (!parsed.success) throw new DomainError("invalid_input");
  const authority = parsed.data;
  let instanceId: string, actorId: string, proof: z.infer<typeof proofSchema>;
  if (request.kind === "create-account") {
    if (
      authority.kind !== "enrolled" ||
      !matchesInstanceEnrollment(
        instanceEnrollmentCommand(request, tokenDigest),
        authority.enrollment,
      )
    )
      throw new DomainError("invalid_input");
    instanceId = authority.enrollment.instanceId;
    actorId = authority.enrollment.userId;
    proof = { kind: "enrolled" };
  } else {
    if (authority.kind !== "authenticated")
      throw new DomainError("invalid_input");
    instanceId = authority.identity.instanceId;
    actorId = authority.identity.actorId;
    proof = { kind: "authenticated", sessionId: authority.identity.sessionId };
  }
  const result = instanceAdmissionCommandSchema.safeParse({
    command: "instance-invitation.admit",
    requestId: request.requestId,
    invitationId: request.invitationId,
    tokenDigest,
    instanceId,
    actorId,
    proof,
  });
  if (!result.success) throw new DomainError("invalid_input");
  return Object.freeze({
    ...result.data,
    proof: Object.freeze(result.data.proof),
  });
}
export function matchesInstanceAdmission(
  commandInput: unknown,
  receiptInput: unknown,
) {
  const command = instanceAdmissionCommandSchema.safeParse(commandInput);
  const receipt = instanceAdmissionReceiptSchema.safeParse(receiptInput);
  return (
    command.success &&
    receipt.success &&
    command.data.requestId === receipt.data.requestId &&
    command.data.invitationId === receipt.data.invitationId &&
    command.data.instanceId === receipt.data.instanceId &&
    command.data.actorId === receipt.data.actorId
  );
}
