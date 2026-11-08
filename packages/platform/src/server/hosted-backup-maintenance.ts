import {
  backupHousekeepingRequestSchema,
  requireBackupHousekeeping,
  backupMaintenanceRequestSchema,
  requireBackupMaintenanceReceipt,
} from "@essential-budget/core/backup-maintenance";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  backupHousekeepingRequest,
  backupMaintenanceRequest,
} from "./backup-maintenance-policy.js";
/** Internal housekeeping only; it never returns staged financial plaintext. */
export function createHostedBackupMaintenance(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return {
    async housekeeping(request: unknown) {
      const parsed = backupHousekeepingRequestSchema.safeParse(request);
      if (!parsed.success) throw new DomainError("invalid_input");
      const response = await exchange.send(
        backupHousekeepingRequest(exchange.projectReference, parsed.data),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return requireBackupHousekeeping(parsed.data, response.body);
    },
    async purge(request: unknown) {
      const parsed = backupMaintenanceRequestSchema.safeParse(request);
      if (!parsed.success) throw new DomainError("invalid_input");
      const response = await exchange.send(
        backupMaintenanceRequest(exchange.projectReference, parsed.data),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return requireBackupMaintenanceReceipt(parsed.data, response.body);
    },
  };
}
