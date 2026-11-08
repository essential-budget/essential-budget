import { z } from "zod";
import { backupCleanupRequestSchema } from "@essential-budget/core/backup-object-cleanup";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";
import { backupStorageKey } from "./backup-storage-policy.js";
const response = {
  kind: "worker" as const,
  status: 200 as const,
  format: "json" as const,
  maximum: 16384,
};
export function backupCleanupRpcRequest(reference: string, input: unknown) {
  const parsed = backupCleanupRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_backup_object_cleanup`,
    method: "POST" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ request: parsed.data }),
    response: { ...response },
  };
}
export function backupCleanupDeleteRequest(reference: string, input: unknown) {
  const key = backupStorageKey(input);
  return {
    url: `${hostedFileOrigin(reference)}/storage/v1/object/eb-backups`,
    method: "DELETE" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ prefixes: [key] }),
    response: { ...response },
  };
}
const deletionSchema = z
  .array(
    z.object({
      name: z.string().max(100),
      bucket_id: z.literal("eb-backups").optional(),
    }),
  )
  .max(1);
export function requireBackupCleanupDelete(input: unknown, reply: unknown) {
  const key = backupStorageKey(input),
    parsed = deletionSchema.safeParse(reply);
  if (!parsed.success || parsed.data.some((row) => row.name !== key))
    throw new DomainError("transport_outcome_unknown");
}
