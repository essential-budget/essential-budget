import { z } from "zod";
import {
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceMemberLookupRequestSchema,
  instanceMemberLookupTargetSchema,
} from "./instance-member-lookup.js";
import {
  INSTANCE_MEMBER_RESET_LIFETIME_MS,
  instanceMemberResetIssueSchema,
} from "./instance-member-reset.js";

const projectReference = hostedConnectionSchema.shape.projectReference;
const target = instanceMemberResetIssueSchema.unwrap().shape.target;

/** Transient credential input only. Its shape never establishes management authority. */
export const instanceOwnerRecoveryCredentialSchema = z.strictObject({
  projectReference,
  managementToken: z
    .string()
    .min(1)
    .max(8192)
    .regex(/^[\x21-\x7e]+$/),
});
const lookupSchema = instanceOwnerRecoveryCredentialSchema
  .extend({
    command: z.literal("instance-owner-recovery.lookup"),
    requestId: uuidSchema,
    email: instanceMemberLookupRequestSchema.unwrap().shape.email,
  })
  .readonly();

const intentFields = {
  projectReference,
  instanceId: uuidSchema,
  requestId: uuidSchema,
  target,
  tokenDigest: instanceMemberResetIssueSchema.unwrap().shape.tokenDigest,
};
/** Exact issuance intent contains no management token, elevated key, raw reset code or password. */
export const instanceOwnerRecoveryIntentSchema = z
  .strictObject({
    command: z.literal("instance-owner-recovery.issue"),
    ...intentFields,
  })
  .readonly();
export type InstanceOwnerRecoveryIntent = z.infer<
  typeof instanceOwnerRecoveryIntentSchema
>;

const requestSchema = z.discriminatedUnion("command", [
  lookupSchema,
  instanceOwnerRecoveryCredentialSchema
    .extend({
      command: z.literal("instance-owner-recovery.issue"),
      ...intentFields,
    })
    .readonly(),
  instanceOwnerRecoveryCredentialSchema
    .extend({
      command: z.literal("instance-owner-recovery.read"),
      ...intentFields,
    })
    .readonly(),
]);
export type InstanceOwnerRecoveryRequest = z.infer<typeof requestSchema>;

const lookupResultFields = {
  command: z.literal("instance-owner-recovery.lookup"),
  requestId: uuidSchema,
  projectReference,
  instanceId: uuidSchema,
  email: instanceMemberLookupTargetSchema.unwrap().shape.email,
};
const lookupResultSchema = z
  .discriminatedUnion("status", [
    z.strictObject({ ...lookupResultFields, status: z.literal("not-found") }),
    z.strictObject({ ...lookupResultFields, status: z.literal("ambiguous") }),
    z.strictObject({ ...lookupResultFields, status: z.literal("ineligible") }),
    z.strictObject({
      ...lookupResultFields,
      status: z.literal("found"),
      target,
    }),
  ])
  .refine(
    (value) => value.status !== "found" || value.target.email === value.email,
  )
  .readonly();
export type InstanceOwnerRecoveryLookupResult = z.infer<
  typeof lookupResultSchema
>;

export const instanceOwnerRecoveryReceiptSchema = z
  .strictObject({
    command: z.literal("instance-owner-recovery.issue"),
    projectReference,
    instanceId: uuidSchema,
    requestId: uuidSchema,
    resetId: uuidSchema,
    target,
    issuedAt: instantSchema,
    expiresAt: instantSchema,
    scopeRevision: versionSchema,
  })
  .refine(
    (value) =>
      Date.parse(value.expiresAt) - Date.parse(value.issuedAt) ===
      INSTANCE_MEMBER_RESET_LIFETIME_MS,
  )
  .readonly();
export type InstanceOwnerRecoveryReceipt = z.infer<
  typeof instanceOwnerRecoveryReceiptSchema
>;

/** Validate the configured destination before any credential may leave its transient owner. */
export function parseInstanceOwnerRecoveryRequest(
  input: unknown,
  expectedProject: unknown,
) {
  const expected = projectReference.safeParse(expectedProject),
    parsed = requestSchema.safeParse(input);
  if (
    !expected.success ||
    !parsed.success ||
    parsed.data.projectReference !== expected.data
  )
    throw new DomainError("invalid_input");
  return parsed.data;
}

export function parseInstanceOwnerRecoveryIntent(input: unknown) {
  const parsed = instanceOwnerRecoveryIntentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** A read reconstructs only its exact original intent, never a replacement grant. */
export function instanceOwnerRecoveryIntent(
  input: unknown,
  expectedProject: unknown,
) {
  const request = parseInstanceOwnerRecoveryRequest(input, expectedProject);
  if (request.command === "instance-owner-recovery.lookup")
    throw new DomainError("invalid_input");
  return parseInstanceOwnerRecoveryIntent({
    command: "instance-owner-recovery.issue",
    projectReference: request.projectReference,
    instanceId: request.instanceId,
    requestId: request.requestId,
    target: request.target,
    tokenDigest: request.tokenDigest,
  });
}

export function parseInstanceOwnerRecoveryLookupResult(input: unknown) {
  const parsed = lookupResultSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** Correlation is not authorization; the service-only lookup must prove current administrator eligibility. */
export function matchesInstanceOwnerRecoveryLookup(
  input: unknown,
  output: unknown,
): boolean {
  const request = lookupSchema.safeParse(input),
    result = lookupResultSchema.safeParse(output);
  return (
    request.success &&
    result.success &&
    request.data.projectReference === result.data.projectReference &&
    request.data.requestId === result.data.requestId &&
    request.data.email === result.data.email
  );
}

/** Historical issuance does not establish current target membership, credential or grant usability. */
export function parseInstanceOwnerRecoveryReceipt(input: unknown) {
  const parsed = instanceOwnerRecoveryReceiptSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

export function matchesInstanceOwnerRecoveryReceipt(
  input: unknown,
  output: unknown,
): boolean {
  const intent = instanceOwnerRecoveryIntentSchema.safeParse(input),
    receipt = instanceOwnerRecoveryReceiptSchema.safeParse(output);
  return (
    intent.success &&
    receipt.success &&
    intent.data.projectReference === receipt.data.projectReference &&
    intent.data.instanceId === receipt.data.instanceId &&
    intent.data.requestId === receipt.data.requestId &&
    intent.data.target.userId === receipt.data.target.userId &&
    intent.data.target.userVersion === receipt.data.target.userVersion &&
    intent.data.target.membershipVersion ===
      receipt.data.target.membershipVersion &&
    intent.data.target.email === receipt.data.target.email
  );
}
