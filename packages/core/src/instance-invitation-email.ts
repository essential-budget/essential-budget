import { z } from "zod";
import {
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { languageSchema } from "./localization.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import { hostedInvitationLink } from "./hosted-invitation-link.js";
import { instanceInvitationTokenSchema } from "./instance-invitation-token.js";
import { instanceInvitationItemSchema } from "./instance-invitations.js";
import { instanceInvitationLifecycle } from "./instance-invitation-state.js";
import { DateUtils } from "./dates.js";
import { commonEn, commonEs } from "./catalogs.js";

const recipientSchema = z
  .email()
  .max(254)
  .refine((value) => value === value.toLowerCase());
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const identity = {
  command: z.literal("instance-invitation.email"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  expectedVersion: versionSchema,
  recipient: recipientSchema,
  language: languageSchema,
};

/** Transient capability input. Never journal this shape or expose its schema diagnostics. */
export const instanceInvitationEmailRequestSchema = z.strictObject({
  ...identity,
  recipient: z.string().trim().toLowerCase().pipe(recipientSchema),
  token: instanceInvitationTokenSchema,
});
export type InstanceInvitationEmailRequest = z.infer<
  typeof instanceInvitationEmailRequestSchema
>;

/** Explicit browser choice identifies an owned issue; raw material and current version come from its owner. */
export const instanceInvitationEmailChoiceSchema =
  instanceInvitationEmailRequestSchema
    .pick({ requestId: true, recipient: true, language: true })
    .extend({ issueRequestId: uuidSchema });
export type InstanceInvitationEmailChoice = z.infer<
  typeof instanceInvitationEmailChoiceSchema
>;

/** Exact recovery intent contains no raw link, provider credential or client-supplied authority. */
export const instanceInvitationEmailIntentSchema = z.strictObject({
  ...identity,
  tokenDigest: digestSchema,
});
export type InstanceInvitationEmailIntent = z.infer<
  typeof instanceInvitationEmailIntentSchema
>;

/** Provider acceptance is not inbox delivery, current invitation validity or membership. */
export const instanceInvitationEmailReceiptSchema = z
  .strictObject({
    ...identity,
    actorId: uuidSchema,
    instanceId: uuidSchema,
    state: z.enum(["attempting", "accepted", "rejected", "unknown"]),
    attemptedAt: instantSchema,
    completedAt: instantSchema.nullable(),
  })
  .refine((value) =>
    value.state === "attempting"
      ? value.completedAt === null
      : value.completedAt !== null && value.completedAt >= value.attemptedAt,
  );
export type InstanceInvitationEmailReceipt = z.infer<
  typeof instanceInvitationEmailReceiptSchema
>;

export function parseInstanceInvitationEmailRequest(input: unknown) {
  const parsed = instanceInvitationEmailRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}

/** Digest correspondence is established by the platform, never by trusting a public request field. */
export function instanceInvitationEmailIntent(
  input: unknown,
  tokenDigest: unknown,
) {
  const request = parseInstanceInvitationEmailRequest(input);
  const parsed = instanceInvitationEmailIntentSchema.safeParse({
    command: request.command,
    requestId: request.requestId,
    invitationId: request.invitationId,
    expectedVersion: request.expectedVersion,
    recipient: request.recipient,
    language: request.language,
    tokenDigest,
  });
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}

export function matchesInstanceInvitationEmailReceipt(
  input: unknown,
  output: unknown,
  actorInput: unknown,
  instanceInput: unknown,
): boolean {
  const intent = instanceInvitationEmailIntentSchema.safeParse(input),
    receipt = instanceInvitationEmailReceiptSchema.safeParse(output),
    actor = uuidSchema.safeParse(actorInput),
    instance = uuidSchema.safeParse(instanceInput);
  return (
    intent.success &&
    receipt.success &&
    actor.success &&
    instance.success &&
    receipt.data.actorId === actor.data &&
    receipt.data.instanceId === instance.data &&
    receipt.data.requestId === intent.data.requestId &&
    receipt.data.invitationId === intent.data.invitationId &&
    receipt.data.expectedVersion === intent.data.expectedVersion &&
    receipt.data.recipient === intent.data.recipient &&
    receipt.data.language === intent.data.language
  );
}

const messageContextSchema = z.strictObject({
  connection: hostedConnectionSchema.extend({
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\p{Cc}\p{Cf}]*$/u),
  }),
  appOrigin: z.string().max(2048),
  invitation: instanceInvitationItemSchema,
  now: instantSchema,
});

/** Use trusted server connection metadata and a current row; the request cannot choose a link origin. */
export function instanceInvitationEmailMessage(
  input: unknown,
  contextInput: unknown,
) {
  const request = parseInstanceInvitationEmailRequest(input),
    parsed = messageContextSchema.safeParse(contextInput);
  if (!parsed.success) throw new DomainError("invalid_input");
  const context = parsed.data;
  if (
    context.invitation.id !== request.invitationId ||
    context.invitation.version !== request.expectedVersion ||
    instanceInvitationLifecycle(context.invitation, context.now) !== "pending"
  )
    throw new DomainError("version_conflict");
  const link = hostedInvitationLink(
    {
      version: 1,
      connection: context.connection,
      invitationId: request.invitationId,
      token: request.token,
    },
    context.appOrigin,
  );
  const copy = request.language === "en" ? commonEn : commonEs;
  const expiry = DateUtils.formatDateTime(
    context.invitation.expiresAt,
    request.language === "en" ? "en-US" : "es-ES",
    "UTC",
  );
  return Object.freeze({
    to: request.recipient,
    subject: copy.groupInvitationEmailSubject,
    text: [
      copy.groupInvitationEmailIntro,
      `${copy.groupInvitationEmailGroup}: ${context.connection.name}`,
      `${copy.groupInvitationEmailExpires}: ${expiry} UTC`,
      copy.groupInvitationEmailInstructions,
      link,
      copy.groupInvitationEmailPrivacy,
    ].join("\n\n"),
  });
}
