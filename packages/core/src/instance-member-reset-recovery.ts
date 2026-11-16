import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceMemberResetIntentSchema,
  instanceMemberResetOutcomeSchema,
  instanceMemberResetTokenSchema,
  matchesInstanceMemberResetOutcome,
  parseInstanceMemberResetRecovery,
} from "./instance-member-reset.js";

/** Null user ownership is the pre-session view; account changes select another journal. */
export const instanceMemberResetRecoveryScopeSchema = z
  .strictObject({
    projectReference: hostedConnectionSchema.shape.projectReference,
    connectionId: uuidSchema,
    userId: uuidSchema.nullable(),
  })
  .readonly();
export type InstanceMemberResetRecoveryScope = z.infer<
  typeof instanceMemberResetRecoveryScopeSchema
>;

const recordSchema = z
  .strictObject({
    version: z.literal(1),
    scope: instanceMemberResetRecoveryScopeSchema,
    intent: instanceMemberResetIntentSchema,
    outcome: instanceMemberResetOutcomeSchema.nullable(),
  })
  .refine(
    (value) =>
      value.outcome === null ||
      matchesInstanceMemberResetOutcome(
        value.intent,
        value.outcome,
        value.outcome.instanceId,
      ),
  )
  .readonly();
export type InstanceMemberResetRecord = z.infer<typeof recordSchema>;

/** Correlation and historical outcomes only; neither grant authority nor an instruction to retry. */
export function parseInstanceMemberResetRecord(input: unknown) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** Older reads cannot erase an observed attempt or terminal outcome. Contradictions remain errors. */
export function mergeInstanceMemberResetRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseInstanceMemberResetRecord(leftInput),
    right = parseInstanceMemberResetRecord(rightInput);
  if (
    JSON.stringify(left.scope) !== JSON.stringify(right.scope) ||
    JSON.stringify(left.intent) !== JSON.stringify(right.intent)
  )
    throw new DomainError("duplicate_request_mismatch");
  const previous = left.outcome,
    next = right.outcome;
  if (previous === null) return right;
  if (next === null) return left;
  if (previous.instanceId !== next.instanceId)
    throw new DomainError("invalid_input");
  if (previous.state === "absent") return right;
  if (next.state === "absent") return left;
  if (previous.attemptedAt !== next.attemptedAt)
    throw new DomainError("invalid_input");
  if (previous.state === "attempting") return right;
  if (next.state === "attempting") return left;
  if (JSON.stringify(previous) !== JSON.stringify(next))
    throw new DomainError("invalid_input");
  return left;
}

/** Digest computation belongs to the platform. Re-entry reconstructs only the original read. */
export function instanceMemberResetRecoveryRequest(
  recordInput: unknown,
  tokenInput: unknown,
  computedDigest: unknown,
) {
  const record = parseInstanceMemberResetRecord(recordInput),
    token = instanceMemberResetTokenSchema.safeParse(tokenInput);
  if (!token.success || computedDigest !== record.intent.tokenDigest)
    throw new DomainError("invalid_input");
  return parseInstanceMemberResetRecovery({
    command: "instance-member-reset.recover",
    resetId: record.intent.resetId,
    requestId: record.intent.requestId,
    token: token.data,
  });
}
