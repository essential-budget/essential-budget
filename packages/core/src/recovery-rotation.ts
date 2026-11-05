import { z } from "zod";
import { uuidSchema, versionSchema } from "./primitives.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";
import { recoveryKeyRecordSchema } from "./recovery-enrollment.js";

/** Only encrypted replacement material crosses the data boundary. */
export const recoveryKeyRotationSchema = z.strictObject({
  command: z.literal("recovery.rotate"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  expectedVersion: versionSchema.max(Number.MAX_SAFE_INTEGER - 1),
  material: recoveryKeyMaterialSchema,
});
export type RecoveryKeyRotation = z.infer<typeof recoveryKeyRotationSchema>;
export const recoveryKeyRotationReceiptSchema = z.strictObject({
  command: z.literal("recovery.rotate"),
  requestId: uuidSchema,
  key: recoveryKeyRecordSchema.omit({ encryptedIdentity: true }),
  scopeRevision: versionSchema,
});
export type RecoveryKeyRotationReceipt = z.infer<
  typeof recoveryKeyRotationReceiptSchema
>;
export function matchesRecoveryKeyRotation(
  request: RecoveryKeyRotation,
  receipt: RecoveryKeyRotationReceipt,
): boolean {
  return (
    receipt.requestId === request.requestId &&
    receipt.key.budgetId === request.budgetId &&
    receipt.key.keyId === request.material.keyId &&
    receipt.key.recipient === request.material.recipient &&
    receipt.key.identitySha256 === request.material.identitySha256 &&
    receipt.key.version === request.expectedVersion + 1
  );
}
