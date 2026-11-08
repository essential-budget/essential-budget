import { z } from "zod";
import { DomainError, uuidSchema, instantSchema } from "./primitives.js";
import { backupCleanupLeaseSchema } from "./backup-object-cleanup.js";
export const restoreImageCleanupLeaseSchema = backupCleanupLeaseSchema.omit({
  generationId: true,
});
export type RestoreImageCleanupLease = z.infer<
  typeof restoreImageCleanupLeaseSchema
>;
export const restoreImageCleanupRequestSchema = z.union([
  z.strictObject({ operation: z.literal("claim") }),
  restoreImageCleanupLeaseSchema
    .omit({ leaseExpiresAt: true })
    .extend({ operation: z.literal("finish"), absent: z.boolean() }),
]);
export const restoreImageCleanupClaimSchema = z.union([
  z.strictObject({ state: z.enum(["cleanup-idle", "lease-lost"]) }),
  restoreImageCleanupLeaseSchema.extend({
    state: z.literal("cleanup-claimed"),
  }),
]);
export const restoreImageCleanupFinishSchema = z.union([
  z.strictObject({ state: z.enum(["lease-lost", "cleanup-blocked"]) }),
  z.strictObject({
    state: z.enum(["cleanup-recorded", "cleanup-retry"]),
    objectId: uuidSchema,
    nextCheckAt: instantSchema,
  }),
]);
export function restoreImageCleanupFinishRequest(
  input: unknown,
  absent: boolean,
) {
  const parsed = restoreImageCleanupLeaseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return restoreImageCleanupRequestSchema.parse({
    objectId: parsed.data.objectId,
    claimToken: parsed.data.claimToken,
    claimFence: parsed.data.claimFence,
    operation: "finish",
    absent,
  });
}
export function requireRestoreImageCleanupFinish(
  input: unknown,
  absent: boolean,
  reply: unknown,
) {
  const lease = restoreImageCleanupLeaseSchema.safeParse(input),
    result = restoreImageCleanupFinishSchema.safeParse(reply);
  if (!lease.success || !result.success) throw new DomainError("invalid_input");
  if (
    result.data.state === "cleanup-recorded" ||
    result.data.state === "cleanup-retry"
  ) {
    if (
      result.data.objectId !== lease.data.objectId ||
      result.data.state !== (absent ? "cleanup-recorded" : "cleanup-retry")
    )
      throw new DomainError("invalid_input");
  }
  return result.data;
}
export function requireRestoreImageCleanupLease(input: unknown, now: number) {
  const lease = restoreImageCleanupLeaseSchema.safeParse(input);
  if (!lease.success) throw new DomainError("invalid_input");
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    Date.parse(lease.data.leaseExpiresAt) <= now
  )
    throw new DomainError("recovery_failed");
  return lease.data;
}
