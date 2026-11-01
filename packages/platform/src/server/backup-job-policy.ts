import { backupJobRequestSchema } from "@essential-budget/core/backup-job";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";
export function backupJobRequest(reference: string, input: unknown) {
  const parsed = backupJobRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_backup_job`,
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
