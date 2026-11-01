import type { CatalogUploadPorts } from "./backup-catalog-step.js";
import { backupCaptureResultSchema } from "@essential-budget/core/backup-worker";
import { DomainError } from "@essential-budget/core/primitives";
import type { JobYieldRequest } from "@essential-budget/core/job-execution";
import type { SnapshotUploadPorts } from "./backup-upload-step.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { createHostedBackupStorage } from "./hosted-backup-storage.js";
import { backupRpcRequest } from "./backup-rpc-policy.js";

/** Server composition only. Public backup job registration requires catalogs and publication. */
export function createHostedBackupWorker(
  input: unknown,
  effects: HostedServiceHttpEffects & { newId(): string },
  signal: AbortSignal,
): SnapshotUploadPorts & {
  capture(claim: JobYieldRequest): Promise<unknown>;
  catalog: CatalogUploadPorts;
} {
  const exchange = createHostedServiceExchange(input, effects, signal);
  const post = async (request: unknown) => {
    const plan = backupRpcRequest(exchange.projectReference, request);
    const response = await exchange.send(plan);
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return response.body;
  };
  const storage = createHostedBackupStorage(input, effects, signal);
  return {
    async capture(claim) {
      const reply = backupCaptureResultSchema.safeParse(
        await post({ ...claim, operation: "capture" }),
      );
      if (!reply.success) throw new DomainError("invalid_input");
      return reply.data;
    },
    context: (claim) => post({ ...claim, operation: "context" }),
    read: (request) => post({ ...request, operation: "read" }),
    reserve: (claim, descriptor) =>
      post({ ...claim, operation: "reserve", descriptor }),
    verify: (claim, descriptor) =>
      post({
        ...claim,
        operation: "verify",
        partId: descriptor.id,
        ciphertextBytes: descriptor.ciphertextBytes,
        ciphertextSha256: descriptor.ciphertextSha256,
      }),
    abandon: (claim, descriptor) =>
      post({ ...claim, operation: "abandon", partId: descriptor.id }),
    storage,
    catalog: {
      prepare: (claim) => post({ ...claim, operation: "catalog-prepare" }),
      reserve: (claim, reference) =>
        post({
          ...claim,
          operation: "catalog-reserve",
          objectId: reference.id,
          ciphertextBytes: reference.ciphertextBytes,
          ciphertextSha256: reference.ciphertextSha256,
        }),
      verify: (claim, reference) =>
        post({
          ...claim,
          operation: "catalog-verify",
          objectId: reference.id,
          ciphertextBytes: reference.ciphertextBytes,
          ciphertextSha256: reference.ciphertextSha256,
        }),
      abandon: (claim, reference) =>
        post({
          ...claim,
          operation: "catalog-abandon",
          objectId: reference.id,
        }),
      storage,
    },
    newId: () => effects.newId(),
  };
}
