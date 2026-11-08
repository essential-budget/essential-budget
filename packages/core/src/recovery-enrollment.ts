import { z } from "zod";
import { instantSchema, uuidSchema, versionSchema } from "./primitives.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";

export const recoveryKeyReadRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});
export type RecoveryKeyReadRequest = z.infer<
  typeof recoveryKeyReadRequestSchema
>;
export const recoveryKeyRecordSchema = recoveryKeyMaterialSchema.extend({
  budgetId: uuidSchema,
  version: versionSchema,
  createdAt: instantSchema,
});
export type RecoveryKeyRecord = z.infer<typeof recoveryKeyRecordSchema>;
export const recoveryKeyReadResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("missing"), budgetId: uuidSchema }),
  z.strictObject({ state: z.literal("ready"), key: recoveryKeyRecordSchema }),
]);
export type RecoveryKeyReadResult = z.infer<typeof recoveryKeyReadResultSchema>;

/** Enrollment creates an absent key only. Rotation is a separate operation. */
export const recoveryKeyEnrollmentSchema = z.strictObject({
  command: z.literal("recovery.enroll"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  expectedVersion: z.literal(0),
  material: recoveryKeyMaterialSchema,
});
export type RecoveryKeyEnrollment = z.infer<typeof recoveryKeyEnrollmentSchema>;
export const recoveryKeyEnrollmentReceiptSchema = z.strictObject({
  command: z.literal("recovery.enroll"),
  requestId: uuidSchema,
  key: recoveryKeyRecordSchema
    .omit({ encryptedIdentity: true })
    .extend({ version: z.literal(1) }),
  scopeRevision: versionSchema,
});
export type RecoveryKeyEnrollmentReceipt = z.infer<
  typeof recoveryKeyEnrollmentReceiptSchema
>;

export function matchesRecoveryKeyRead(
  request: RecoveryKeyReadRequest,
  result: RecoveryKeyReadResult,
): boolean {
  return (
    request.budgetId ===
    (result.state === "missing" ? result.budgetId : result.key.budgetId)
  );
}
export function matchesRecoveryKeyEnrollment(
  request: RecoveryKeyEnrollment,
  receipt: RecoveryKeyEnrollmentReceipt,
): boolean {
  return (
    receipt.requestId === request.requestId &&
    receipt.key.budgetId === request.budgetId &&
    receipt.key.keyId === request.material.keyId &&
    receipt.key.recipient === request.material.recipient &&
    receipt.key.identitySha256 === request.material.identitySha256
  );
}
