import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  instanceEmailConfigurationIntentSchema,
  instanceEmailConfigurationReceiptSchema,
  parseInstanceEmailConfigurationIntent,
  parseInstanceEmailConfigurationReceipt,
  matchesInstanceEmailConfigurationReceipt,
} from "./instance-email-configuration.js";

export const instanceEmailConfigurationRecoveryScopeSchema = z.strictObject({
  projectReference: hostedConnectionSchema.shape.projectReference,
  instanceId: uuidSchema,
  actorId: uuidSchema,
});
export type InstanceEmailConfigurationRecoveryScope = z.infer<
  typeof instanceEmailConfigurationRecoveryScopeSchema
>;
const recordSchema = z
  .strictObject({
    version: z.literal(1),
    scope: instanceEmailConfigurationRecoveryScopeSchema,
    intent: instanceEmailConfigurationIntentSchema,
    receipt: instanceEmailConfigurationReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.receipt === null ||
      matchesInstanceEmailConfigurationReceipt(
        value.intent,
        value.receipt,
        value.scope.actorId,
        value.scope.instanceId,
      ),
  );
export type InstanceEmailConfigurationRecord = z.infer<typeof recordSchema>;

/** Public intent and historical receipt contain no credentials or credential fingerprints. */
export function parseInstanceEmailConfigurationRecord(input: unknown) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({
    version: parsed.data.version,
    scope: Object.freeze(parsed.data.scope),
    intent: parseInstanceEmailConfigurationIntent(parsed.data.intent),
    receipt:
      parsed.data.receipt === null
        ? null
        : parseInstanceEmailConfigurationReceipt(parsed.data.receipt),
  });
}

/** An observation cannot erase or replace a previously confirmed original. */
export function mergeInstanceEmailConfigurationRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseInstanceEmailConfigurationRecord(leftInput),
    right = parseInstanceEmailConfigurationRecord(rightInput);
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

/** Separate immutable keys prevent older views from overwriting an observed receipt. */
export function instanceEmailConfigurationRecordKey(input: unknown): string {
  const record = parseInstanceEmailConfigurationRecord(input);
  return `${record.intent.requestId}:${record.receipt === null ? "intent" : "receipt"}`;
}
