import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
  matchesInstanceMemberResetIssueReceipt,
} from "./instance-member-reset.js";

export const instanceMemberResetIssueRecoveryScopeSchema = z
  .strictObject({
    projectReference: hostedConnectionSchema.shape.projectReference,
    instanceId: uuidSchema,
    actorId: uuidSchema,
  })
  .readonly();
export type InstanceMemberResetIssueRecoveryScope = z.infer<
  typeof instanceMemberResetIssueRecoveryScopeSchema
>;

const recordSchema = z
  .strictObject({
    version: z.literal(1),
    scope: instanceMemberResetIssueRecoveryScopeSchema,
    intent: instanceMemberResetIssueSchema,
    receipt: instanceMemberResetIssueReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.receipt === null ||
      matchesInstanceMemberResetIssueReceipt(
        value.intent,
        value.receipt,
        value.scope.actorId,
        value.scope.instanceId,
      ),
  )
  .readonly();
export type InstanceMemberResetIssueRecord = z.infer<typeof recordSchema>;

/** Durable exact issuance only: no capability, password, redemption or retry instruction. */
export function parseInstanceMemberResetIssueRecord(input: unknown) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** A historical issuance is immutable, even after expiry, supersession or a later absent read. */
export function mergeInstanceMemberResetIssueRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseInstanceMemberResetIssueRecord(leftInput),
    right = parseInstanceMemberResetIssueRecord(rightInput);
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
