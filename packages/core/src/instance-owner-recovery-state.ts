import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import { instanceMemberResetTokenSchema } from "./instance-member-reset.js";
import {
  instanceOwnerRecoveryCredentialSchema,
  instanceOwnerRecoveryIntentSchema,
  instanceOwnerRecoveryReceiptSchema,
  matchesInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryLookupResult,
  parseInstanceOwnerRecoveryReceipt,
} from "./instance-owner-recovery.js";

/** Management history belongs to a selected connection, without an invented application actor. */
export const instanceOwnerRecoveryScopeSchema = z
  .strictObject({
    projectReference: hostedConnectionSchema.shape.projectReference,
    connectionId: uuidSchema,
  })
  .readonly();
export type InstanceOwnerRecoveryScope = z.infer<
  typeof instanceOwnerRecoveryScopeSchema
>;

const recordSchema = z
  .strictObject({
    version: z.literal(1),
    scope: instanceOwnerRecoveryScopeSchema,
    intent: instanceOwnerRecoveryIntentSchema,
    receipt: instanceOwnerRecoveryReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.scope.projectReference === value.intent.projectReference &&
      (value.receipt === null ||
        matchesInstanceOwnerRecoveryReceipt(value.intent, value.receipt)),
  )
  .readonly();
export type InstanceOwnerRecoveryRecord = z.infer<typeof recordSchema>;

/** Durable originals exclude management credentials, reset capabilities and passwords. */
export function parseInstanceOwnerRecoveryRecord(input: unknown) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** Absence cannot erase history; conflicting originals and changed receipts remain errors. */
export function mergeInstanceOwnerRecoveryRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseInstanceOwnerRecoveryRecord(leftInput),
    right = parseInstanceOwnerRecoveryRecord(rightInput);
  if (
    JSON.stringify(left.scope) !== JSON.stringify(right.scope) ||
    JSON.stringify(left.intent) !== JSON.stringify(right.intent)
  )
    throw new DomainError("duplicate_request_mismatch");
  if (left.receipt === null) return right;
  if (right.receipt === null) return left;
  if (JSON.stringify(left.receipt) !== JSON.stringify(right.receipt))
    throw new DomainError("invalid_input");
  return left;
}

const selectionSchema = z.strictObject({
  projectReference: hostedConnectionSchema.shape.projectReference,
  requestId: uuidSchema,
  selection: z.unknown(),
  tokenDigest: instanceOwnerRecoveryIntentSchema.unwrap().shape.tokenDigest,
});

/** Current-view selection supplies intent only; fresh Management proof and SQL still authorize it. */
export function instanceOwnerRecoveryFromSelection(input: unknown) {
  const parsed = selectionSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const value = parsed.data,
    selection = parseInstanceOwnerRecoveryLookupResult(value.selection);
  if (
    selection.projectReference !== value.projectReference ||
    selection.status !== "found"
  )
    throw new DomainError("denied");
  return instanceOwnerRecoveryIntentSchema.parse({
    command: "instance-owner-recovery.issue",
    projectReference: value.projectReference,
    instanceId: selection.instanceId,
    requestId: value.requestId,
    target: selection.target,
    tokenDigest: value.tokenDigest,
  });
}

/** New transient authority may read an exact original without creating or renewing any grant. */
export function instanceOwnerRecoveryReadRequest(
  recordInput: unknown,
  credentialInput: unknown,
) {
  const record = parseInstanceOwnerRecoveryRecord(recordInput),
    credential =
      instanceOwnerRecoveryCredentialSchema.safeParse(credentialInput);
  if (
    !credential.success ||
    credential.data.projectReference !== record.scope.projectReference
  )
    throw new DomainError("invalid_input");
  return Object.freeze({
    ...record.intent,
    command: "instance-owner-recovery.read" as const,
    managementToken: credential.data.managementToken,
  });
}

/** Historical issuance and view-owned material never establish current target or grant authority. */
export function instanceOwnerRecoveryIssuedMaterial(
  receiptInput: unknown,
  tokenInput: unknown,
  nowInput: unknown,
) {
  const receipt = parseInstanceOwnerRecoveryReceipt(receiptInput),
    token = instanceMemberResetTokenSchema.safeParse(tokenInput),
    now = instantSchema.safeParse(nowInput);
  if (!token.success || !now.success) throw new DomainError("invalid_input");
  if (now.data < receipt.issuedAt || now.data >= receipt.expiresAt)
    throw new DomainError("denied");
  return Object.freeze({
    resetId: receipt.resetId,
    token: token.data,
    expiresAt: receipt.expiresAt,
  });
}
