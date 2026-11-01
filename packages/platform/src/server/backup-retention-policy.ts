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
  const selected = z.enum(["retire", "expire"]).safeParse(operation);
  if (!selected.success) throw new DomainError("invalid_input");
  const parsed = (
    selected.data === "retire"
      ? backupRetirementRequestSchema
      : backupDownloadExpiryRequestSchema
  ).safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/${selected.data === "retire" ? "fn_backup_retire" : "fn_backup_download_expire"}`,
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
