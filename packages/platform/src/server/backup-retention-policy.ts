import { backupDiscardRequestSchema } from "@essential-budget/core/backup-discard";
import { z } from "zod";
import { backupRetirementRequestSchema } from "@essential-budget/core/backup-retirement";
import { backupDownloadExpiryRequestSchema } from "@essential-budget/core/backup-download-lease";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";
/** Only fixed own-project housekeeping endpoints are selectable. */
export function backupRetentionRequest(
  reference: string,
  operation: unknown,
  input: unknown,
) {
  const selected = z.enum(["retire", "expire", "discard"]).safeParse(operation);
  if (!selected.success) throw new DomainError("invalid_input");
  const schemas = {
    retire: backupRetirementRequestSchema,
    expire: backupDownloadExpiryRequestSchema,
    discard: backupDiscardRequestSchema,
  };
  const destinations = {
    retire: "fn_backup_retire",
    expire: "fn_backup_download_expire",
    discard: "fn_backup_discard",
  };
  const parsed = schemas[selected.data].safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/${destinations[selected.data]}`,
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
