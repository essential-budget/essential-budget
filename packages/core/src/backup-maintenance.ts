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
