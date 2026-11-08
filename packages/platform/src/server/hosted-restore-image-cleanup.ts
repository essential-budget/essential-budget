import { DomainError } from "@essential-budget/core/primitives";
import {
  restoreImageCleanupFinishRequest,
  requireRestoreImageCleanupFinish,
  requireRestoreImageCleanupLease,
} from "@essential-budget/core/restore-image-cleanup";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { storageDeletionFor } from "./hosted-file-policy.js";
import { backupStorageAbsent } from "./backup-storage-policy.js";
import {
  restoreImageCleanupRpcRequest,
  restoreImageCleanupDeleteRequest,
  restoreImageCleanupReadRequest,
} from "./restore-image-cleanup-policy.js";
import type { RestoreImageCleanupPorts } from "./restore-image-cleanup-step.js";

export function createHostedRestoreImageCleanup(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
): RestoreImageCleanupPorts {
  const exchange = createHostedServiceExchange(input, effects, signal);
  const post = async (input: unknown) => {
    const reply = await exchange.send(
      restoreImageCleanupRpcRequest(exchange.projectReference, input),
    );
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return reply.body;
  };
  const current = (input: unknown) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return requireRestoreImageCleanupLease(input, effects.now());
  };
  return {
    now: () => effects.now(),
    claim: () => post({ operation: "claim" }),
    async remove(input) {
      const lease = current(input);
      const deleted = await exchange.send(
        restoreImageCleanupDeleteRequest(exchange.projectReference, lease),
      );
      current(lease);
      storageDeletionFor(lease.objectId, deleted.body);
      const absence = await exchange.send(
        restoreImageCleanupReadRequest(exchange.projectReference, lease),
      );
      current(lease);
      if (!backupStorageAbsent(absence.status, absence.body))
        throw new DomainError("transport_outcome_unknown");
    },
    async finish(input, absent) {
      const lease = current(input);
      return requireRestoreImageCleanupFinish(
        lease,
        absent,
        await post(restoreImageCleanupFinishRequest(lease, absent)),
      );
    },
  };
}
