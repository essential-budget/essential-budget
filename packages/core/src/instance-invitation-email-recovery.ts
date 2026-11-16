import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceInvitationEmailIntentSchema,
  instanceInvitationEmailReceiptSchema,
  matchesInstanceInvitationEmailReceipt,
} from "./instance-invitation-email.js";

export const instanceInvitationEmailRecoveryScopeSchema = z.strictObject({
  projectReference: hostedConnectionSchema.shape.projectReference,
  instanceId: uuidSchema,
  actorId: uuidSchema,
});
export type InstanceInvitationEmailRecoveryScope = z.infer<
  typeof instanceInvitationEmailRecoveryScopeSchema
>;
const recordSchema = z
  .strictObject({
    version: z.literal(1),
    scope: instanceInvitationEmailRecoveryScopeSchema,
    intent: instanceInvitationEmailIntentSchema,
    receipt: instanceInvitationEmailReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.receipt === null ||
      matchesInstanceInvitationEmailReceipt(
        value.intent,
        value.receipt,
        value.scope.actorId,
        value.scope.instanceId,
      ),
  );
export type InstanceInvitationEmailRecord = z.infer<typeof recordSchema>;

/** Exact durable intent and observed public outcome; never a bearer capability or send instruction. */
export function parseInstanceInvitationEmailRecord(input: unknown) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({
    version: parsed.data.version,
    scope: Object.freeze(parsed.data.scope),
    intent: Object.freeze(parsed.data.intent),
    receipt:
      parsed.data.receipt === null ? null : Object.freeze(parsed.data.receipt),
  });
}

/** Late reads cannot erase a confirmed result; unknown may later resolve to the same original fact. */
export function mergeInstanceInvitationEmailRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseInstanceInvitationEmailRecord(leftInput),
    right = parseInstanceInvitationEmailRecord(rightInput);
  if (
    JSON.stringify(left.scope) !== JSON.stringify(right.scope) ||
    JSON.stringify(left.intent) !== JSON.stringify(right.intent)
  )
    throw new DomainError("duplicate_request_mismatch");
  const prior = left.receipt,
    next = right.receipt;
  if (prior === null) return right;
  if (next === null) return left;
  if (prior.attemptedAt !== next.attemptedAt)
    throw new DomainError("invalid_input");
  const priorKnown = prior.state === "accepted" || prior.state === "rejected",
    nextKnown = next.state === "accepted" || next.state === "rejected";
  if (priorKnown) {
    if (nextKnown && JSON.stringify(prior) !== JSON.stringify(next))
      throw new DomainError("invalid_input");
    return left;
  }
  if (nextKnown) return right;
  if (prior.state === "attempting") return right;
  if (next.state === "attempting") return left;
  return prior.completedAt! >= next.completedAt! ? left : right;
}

/** Append-only observation keys stop an older tab from overwriting a stronger stored receipt. */
export function instanceInvitationEmailRecordKey(input: unknown): string {
  const record = parseInstanceInvitationEmailRecord(input),
    receipt = record.receipt;
  return receipt === null
    ? `${record.intent.requestId}:intent`
    : `${record.intent.requestId}:${receipt.state}:${receipt.attemptedAt}:${receipt.completedAt ?? "pending"}`;
}
