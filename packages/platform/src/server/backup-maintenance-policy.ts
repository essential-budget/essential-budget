import { backupMaintenanceRequestSchema } from "@essential-budget/core/backup-maintenance";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";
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
