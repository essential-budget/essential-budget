import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { backupWorkerRequestSchema } from "@essential-budget/core/backup-worker";

/** A fixed service-only endpoint and strict operation allowlist; no caller-selected SQL or URL. */
export function backupRpcRequest(reference: string, input: unknown) {
  const parsed = backupWorkerRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: hostedFileOrigin(reference) + "/rest/v1/rpc/fn_backup_worker",
    method: "POST" as const,
    body: JSON.stringify({ request: parsed.data }),
    contentType: "application/json" as const,
    response: {
      kind: "worker" as const,
      status: 200 as const,
      format: "json" as const,
      maximum:
        parsed.data.operation === "read"
          ? 6 * 1024 * 1024
          : parsed.data.operation === "catalog-prepare"
            ? 512 * 1024
            : 16384,
    },
  };
}
