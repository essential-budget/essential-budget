import { z } from "zod";
import {
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { instanceMemberLookupTargetSchema } from "./instance-member-lookup.js";
import { passwordSignInSchema } from "./hosted-connection.js";

export const INSTANCE_MEMBER_RESET_TOKEN_BYTES = 32;
export const INSTANCE_MEMBER_RESET_LIFETIME_MS = 30 * 60 * 1_000;
export const instanceMemberResetTokenSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const targetSchema = instanceMemberLookupTargetSchema
  .unwrap()
  .pick({
    userId: true,
    userVersion: true,
    membershipVersion: true,
    email: true,
  })
  .readonly();

/** Digest-only intent. Selection versions never confer reset authority. */
export const instanceMemberResetIssueSchema = z
  .strictObject({
    command: z.literal("instance-member-reset.issue"),
    requestId: uuidSchema,
    target: targetSchema,
    tokenDigest: digestSchema,
  })
  .readonly();
export type InstanceMemberResetIssue = z.infer<
  typeof instanceMemberResetIssueSchema
>;

/** Historical issuance, not permission to redeem or evidence of a password change. */
export const instanceMemberResetIssueReceiptSchema = z
  .strictObject({
    command: z.literal("instance-member-reset.issue"),
    requestId: uuidSchema,
    resetId: uuidSchema,
    instanceId: uuidSchema,
    actorId: uuidSchema,
    target: targetSchema,
    issuedAt: instantSchema,
    expiresAt: instantSchema,
    scopeRevision: versionSchema,
  })
  .refine((value) => value.actorId !== value.target.userId)
  .refine(
    (value) =>
      Date.parse(value.expiresAt) - Date.parse(value.issuedAt) ===
      INSTANCE_MEMBER_RESET_LIFETIME_MS,
  )
  .readonly();
export type InstanceMemberResetIssueReceipt = z.infer<
  typeof instanceMemberResetIssueReceiptSchema
>;

const original = { resetId: uuidSchema, requestId: uuidSchema };

/** Transient only. Neither this shape nor its schema diagnostics may enter storage or logs. */
export const instanceMemberResetRedeemSchema = z
  .strictObject({
    command: z.literal("instance-member-reset.redeem"),
    ...original,
    token: instanceMemberResetTokenSchema,
    password: passwordSignInSchema.shape.password,
  })
  .refine((value) => value.password !== value.token)
  .readonly();
export type InstanceMemberResetRedeem = z.infer<
  typeof instanceMemberResetRedeemSchema
>;

/** The same capability authenticates an original read; no password or replacement intent is accepted. */
export const instanceMemberResetRecoverySchema = z
  .strictObject({
    command: z.literal("instance-member-reset.recover"),
    ...original,
    token: instanceMemberResetTokenSchema,
  })
  .readonly();
export type InstanceMemberResetRecovery = z.infer<
  typeof instanceMemberResetRecoverySchema
>;

/** Persistable correlation only. This digest is never accepted as redemption or recovery authority. */
export const instanceMemberResetIntentSchema = z
  .strictObject({
    ...original,
    tokenDigest: digestSchema,
  })
  .readonly();
export type InstanceMemberResetIntent = z.infer<
  typeof instanceMemberResetIntentSchema
>;

const outcome = {
  command: z.literal("instance-member-reset.result"),
  ...original,
  instanceId: uuidSchema,
};
export const instanceMemberResetOutcomeSchema = z
  .discriminatedUnion("state", [
    z.strictObject({ ...outcome, state: z.literal("absent") }),
    z.strictObject({
      ...outcome,
      state: z.literal("attempting"),
      attemptedAt: instantSchema,
    }),
    z
      .strictObject({
        ...outcome,
        state: z.literal("committed"),
        attemptedAt: instantSchema,
        committedAt: instantSchema,
      })
      .refine((value) => value.committedAt >= value.attemptedAt),
    z
      .strictObject({
        ...outcome,
        state: z.literal("refused"),
        attemptedAt: instantSchema,
        refusedAt: instantSchema,
      })
      .refine((value) => value.refusedAt >= value.attemptedAt),
  ])
  .readonly();
export type InstanceMemberResetOutcome = z.infer<
  typeof instanceMemberResetOutcomeSchema
>;

export function parseInstanceMemberResetIssue(input: unknown) {
  const parsed = instanceMemberResetIssueSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function parseInstanceMemberResetIssueReceipt(input: unknown) {
  const parsed = instanceMemberResetIssueReceiptSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function parseInstanceMemberResetRedeem(input: unknown) {
  const parsed = instanceMemberResetRedeemSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function parseInstanceMemberResetRecovery(input: unknown) {
  const parsed = instanceMemberResetRecoverySchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function parseInstanceMemberResetOutcome(input: unknown) {
  const parsed = instanceMemberResetOutcomeSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** Digest computation belongs to the platform; a caller-supplied digest is not proof of possession. */
export function instanceMemberResetIntent(
  input: unknown,
  tokenDigest: unknown,
) {
  const request = parseInstanceMemberResetRedeem(input);
  const parsed = instanceMemberResetIntentSchema.safeParse({
    resetId: request.resetId,
    requestId: request.requestId,
    tokenDigest,
  });
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

export function matchesInstanceMemberResetIssueReceipt(
  input: unknown,
  output: unknown,
  actorInput: unknown,
  instanceInput: unknown,
) {
  const issue = instanceMemberResetIssueSchema.safeParse(input),
    receipt = instanceMemberResetIssueReceiptSchema.safeParse(output),
    actor = uuidSchema.safeParse(actorInput),
    instance = uuidSchema.safeParse(instanceInput);
  return (
    issue.success &&
    receipt.success &&
    actor.success &&
    instance.success &&
    receipt.data.requestId === issue.data.requestId &&
    receipt.data.actorId === actor.data &&
    receipt.data.instanceId === instance.data &&
    receipt.data.target.userId === issue.data.target.userId &&
    receipt.data.target.email === issue.data.target.email &&
    receipt.data.target.userVersion === issue.data.target.userVersion &&
    receipt.data.target.membershipVersion ===
      issue.data.target.membershipVersion
  );
}

/** A result establishes only the original attempt's outcome, never current password or membership. */
export function matchesInstanceMemberResetOutcome(
  input: unknown,
  output: unknown,
  instanceInput: unknown,
) {
  const intent = instanceMemberResetIntentSchema.safeParse(input),
    result = instanceMemberResetOutcomeSchema.safeParse(output),
    instance = uuidSchema.safeParse(instanceInput);
  return (
    intent.success &&
    result.success &&
    instance.success &&
    result.data.instanceId === instance.data &&
    result.data.requestId === intent.data.requestId &&
    result.data.resetId === intent.data.resetId
  );
}
