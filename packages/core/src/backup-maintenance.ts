import {
  backupRetirementResultSchema,
  requireBackupRetirement,
} from "./backup-retirement.js";
import {
  backupDiscardResultSchema,
  requireBackupDiscard,
} from "./backup-discard.js";
import {
  backupDownloadExpiryRequestSchema,
  backupDownloadExpiryResultSchema,
  requireBackupDownloadExpiry,
} from "./backup-download-lease.js";
import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
export const backupMaintenanceRequestSchema = z.strictObject({
  operation: z.literal("purge-snapshot"),
  generationId: uuidSchema,
  limitRows: countSchema.min(1).max(256),
});
export const backupMaintenanceResultSchema = z.union([
  z.strictObject({ state: z.literal("unavailable") }),
  z
    .strictObject({
      state: z.literal("snapshot-purged"),
      generationId: uuidSchema,
      deletedRows: countSchema.max(256),
      purgedRows: countSchema,
      rowCount: countSchema.positive(),
      complete: z.boolean(),
    })
    .refine(
      (value) =>
        value.deletedRows <= value.purgedRows &&
        value.purgedRows <= value.rowCount &&
        value.complete === (value.purgedRows === value.rowCount),
    ),
]);
export function requireBackupMaintenanceReceipt(
  request: unknown,
  reply: unknown,
) {
  const input = backupMaintenanceRequestSchema.safeParse(request),
    result = backupMaintenanceResultSchema.safeParse(reply);
  if (!input.success || !result.success) throw new DomainError("invalid_input");
  if (
    result.data.state === "snapshot-purged" &&
    (result.data.generationId !== input.data.generationId ||
      result.data.deletedRows > input.data.limitRows)
  )
    throw new DomainError("invalid_input");
  return result.data;
}

const idleHousekeepingSchema = z.strictObject({ state: z.literal("idle") });
export const backupHousekeepingRequestSchema =
  backupDownloadExpiryRequestSchema;
export const backupHousekeepingResultSchema = z.strictObject({
  state: z.literal("housekeeping"),
  expired: backupDownloadExpiryResultSchema,
  purge: z.union([idleHousekeepingSchema, backupMaintenanceResultSchema]),
  retirement: z.union([idleHousekeepingSchema, backupRetirementResultSchema]),
  discard: z.union([idleHousekeepingSchema, backupDiscardResultSchema]),
});
/** SQL selects eligible identities; every confirmed batch remains within the requested bound. */
export function requireBackupHousekeeping(request: unknown, reply: unknown) {
  const input = backupHousekeepingRequestSchema.safeParse(request),
    result = backupHousekeepingResultSchema.safeParse(reply);
  if (!input.success || !result.success) throw new DomainError("invalid_input");
  const value = result.data;
  requireBackupDownloadExpiry(input.data, value.expired);
  if ("generationId" in value.purge)
    requireBackupMaintenanceReceipt(
      {
        operation: "purge-snapshot",
        generationId: value.purge.generationId,
        limitRows: input.data.limitRows,
      },
      value.purge,
    );
  if ("generationId" in value.retirement)
    requireBackupRetirement(
      {
        generationId: value.retirement.generationId,
        limitRows: input.data.limitRows,
      },
      value.retirement,
    );
  if ("generationId" in value.discard)
    requireBackupDiscard(
      {
        generationId: value.discard.generationId,
        limitRows: input.data.limitRows,
      },
      value.discard,
    );
  return value;
}
