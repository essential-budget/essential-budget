import {
  backupCleanupLeaseSchema,
  backupCleanupFinishRequest,
  requireBackupCleanupFinish,
} from "@essential-budget/core/backup-object-cleanup";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  backupCleanupRpcRequest,
  backupCleanupDeleteRequest,
  requireBackupCleanupDelete,
} from "./backup-object-cleanup-policy.js";
import {
  backupStorageRequest,
  backupStorageAbsent,
} from "./backup-storage-policy.js";
import type { BackupCleanupPorts } from "./backup-object-cleanup-step.js";
export function createHostedBackupObjectCleanup(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
): BackupCleanupPorts {
  const exchange = createHostedServiceExchange(input, effects, signal);
  const post = async (request: unknown) => {
    const reply = await exchange.send(
      backupCleanupRpcRequest(exchange.projectReference, request),
    );
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return reply.body;
  };
  return {
    claim: () => post({ operation: "claim" }),
    async remove(input) {
      const lease = backupCleanupLeaseSchema.parse(input),
        object = { generationId: lease.generationId, id: lease.objectId };
      const deletion = await exchange.send(
        backupCleanupDeleteRequest(exchange.projectReference, object),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      requireBackupCleanupDelete(object, deletion.body);
      const plan = backupStorageRequest(
        exchange.projectReference,
        "read",
        object,
      );
      const absence = await exchange.send({
        ...plan,
        response: { kind: "storage-read", maximum: 201 },
      });
      if (signal.aborted || !backupStorageAbsent(absence.status, absence.body))
        throw new DomainError("transport_outcome_unknown");
    },
    async finish(lease, absent) {
      return requireBackupCleanupFinish(
        lease,
        absent,
        await post(backupCleanupFinishRequest(lease, absent)),
      );
    },
  };
}
