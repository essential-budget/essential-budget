import { z } from "zod";
import {
  backupHousekeepingRequestSchema,
  backupHousekeepingResultSchema,
  backupMaintenanceRequestSchema,
} from "@essential-budget/core/backup-maintenance";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError, countSchema } from "@essential-budget/core/primitives";
export function backupMaintenanceRequest(reference: string, input: unknown) {
  const parsed = backupMaintenanceRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_backup_maintenance`,
    method: "POST" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ request: parsed.data }),
    response: {
      kind: "worker" as const,
      status: 200 as const,
      format: "json" as const,
      maximum: 16384,
    },
  };
}

export function backupHousekeepingRequest(reference: string, input: unknown) {
  const parsed = backupHousekeepingRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_backup_housekeeping`,
    method: "POST" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ request: parsed.data }),
    response: {
      kind: "worker" as const,
      status: 200 as const,
      format: "json" as const,
      maximum: 16384,
    },
  };
}
export function backupHousekeepingCounts(input: unknown) {
  const value = backupHousekeepingResultSchema.parse(input);
  return {
    expiredDownloads: value.expired.releasedCount,
    purgedRows:
      value.purge.state === "snapshot-purged" ? value.purge.deletedRows : 0,
    retiredEntries:
      value.retirement.state === "retirement-progress"
        ? value.retirement.removedCount
        : 0,
    discardedEntries:
      value.discard.state === "discard-progress"
        ? value.discard.removedCount
        : 0,
    closedGenerations:
      Number(value.retirement.state === "generation-unlinked") +
      Number(value.discard.state === "generation-unlinked"),
  };
}
export const backupHousekeepingSummarySchema = z
  .strictObject({
    state: z.enum(["complete", "skipped", "interrupted"]),
    expiredDownloads: countSchema.max(256),
    purgedRows: countSchema.max(256),
    retiredEntries: countSchema.max(256),
    discardedEntries: countSchema.max(256),
    closedGenerations: countSchema.max(2),
    objects: z.enum([
      "skipped",
      "interrupted",
      "cleanup-idle",
      "lease-lost",
      "cleanup-blocked",
      "cleanup-recorded",
      "cleanup-retry",
    ]),
  })
  .refine(
    (value) =>
      value.state !== "skipped" ||
      (value.expiredDownloads === 0 &&
        value.purgedRows === 0 &&
        value.retiredEntries === 0 &&
        value.discardedEntries === 0 &&
        value.closedGenerations === 0 &&
        value.objects === "skipped"),
  );
