import { z } from "zod";
import {
  DomainError,
  uuidSchema,
  versionSchema,
  instantSchema,
} from "./primitives.js";
const identity = { generationId: uuidSchema, objectId: uuidSchema };
export const backupCleanupLeaseSchema = z.strictObject({
  ...identity,
  claimToken: uuidSchema,
  claimFence: versionSchema,
  leaseExpiresAt: instantSchema,
});
export const backupCleanupRequestSchema = z.union([
  z.strictObject({ operation: z.literal("claim") }),
  backupCleanupLeaseSchema
    .omit({ leaseExpiresAt: true })
    .extend({ operation: z.literal("finish"), absent: z.boolean() }),
]);
export const backupCleanupClaimSchema = z.union([
  z.strictObject({ state: z.enum(["cleanup-idle", "lease-lost"]) }),
  backupCleanupLeaseSchema.extend({ state: z.literal("cleanup-claimed") }),
]);
export const backupCleanupFinishSchema = z.union([
  z.strictObject({ state: z.enum(["lease-lost", "cleanup-blocked"]) }),
  z.strictObject({
    ...identity,
    state: z.enum(["cleanup-recorded", "cleanup-retry"]),
    nextCheckAt: instantSchema,
  }),
]);
export type BackupCleanupLease = z.infer<typeof backupCleanupLeaseSchema>;
export function backupCleanupFinishRequest(lease: unknown, absent: boolean) {
  const checked = backupCleanupLeaseSchema.safeParse(lease);
  if (!checked.success) throw new DomainError("invalid_input");
  return backupCleanupRequestSchema.parse({
    generationId: checked.data.generationId,
    objectId: checked.data.objectId,
    claimToken: checked.data.claimToken,
    claimFence: checked.data.claimFence,
    operation: "finish",
    absent,
  });
}
export function requireBackupCleanupFinish(
  lease: unknown,
  absent: boolean,
  reply: unknown,
) {
  const checked = backupCleanupLeaseSchema.safeParse(lease),
    result = backupCleanupFinishSchema.safeParse(reply);
  if (!checked.success || !result.success)
    throw new DomainError("invalid_input");
  if (
    result.data.state === "cleanup-recorded" ||
    result.data.state === "cleanup-retry"
  ) {
    if (
      result.data.generationId !== checked.data.generationId ||
      result.data.objectId !== checked.data.objectId ||
      result.data.state !== (absent ? "cleanup-recorded" : "cleanup-retry")
    )
      throw new DomainError("invalid_input");
  }
  return result.data;
}
