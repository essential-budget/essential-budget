import {
  backupDiscardRequestSchema,
  requireBackupDiscard,
} from "@essential-budget/core/backup-discard";
import {
  backupRetirementRequestSchema,
  requireBackupRetirement,
} from "@essential-budget/core/backup-retirement";
import {
  backupDownloadExpiryRequestSchema,
  requireBackupDownloadExpiry,
} from "@essential-budget/core/backup-download-lease";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { backupRetentionRequest } from "./backup-retention-policy.js";
/** Internal bounded housekeeping; metadata unlinking is distinct from Storage absence. */
export function createHostedBackupRetention(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return {
    async retire(request: unknown) {
      const parsed = backupRetirementRequestSchema.safeParse(request);
      if (!parsed.success) throw new DomainError("invalid_input");
      const response = await exchange.send(
        backupRetentionRequest(
          exchange.projectReference,
          "retire",
          parsed.data,
        ),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return requireBackupRetirement(parsed.data, response.body);
    },
    async discard(request: unknown) {
      const parsed = backupDiscardRequestSchema.safeParse(request);
      if (!parsed.success) throw new DomainError("invalid_input");
      const response = await exchange.send(
        backupRetentionRequest(
          exchange.projectReference,
          "discard",
          parsed.data,
        ),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return requireBackupDiscard(parsed.data, response.body);
    },
    async expire(request: unknown) {
      const parsed = backupDownloadExpiryRequestSchema.safeParse(request);
      if (!parsed.success) throw new DomainError("invalid_input");
      const response = await exchange.send(
        backupRetentionRequest(
          exchange.projectReference,
          "expire",
          parsed.data,
        ),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return requireBackupDownloadExpiry(parsed.data, response.body);
    },
  };
}
