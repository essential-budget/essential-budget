import { DomainError } from "@essential-budget/core/primitives";
import { snapshotUploadDescriptorSchema } from "@essential-budget/core/backup-upload";
import { validateSnapshotObject } from "@essential-budget/core/backup-object";
import { interruptible } from "../async-request.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  backupStorageRequest,
  requireBackupUploadReply,
  backupStorageAbsent,
} from "./backup-storage-policy.js";

/** Private immutable-object transport; callers still need current fenced SQL authority. */
export function createHostedBackupStorage(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return {
    async upload(descriptor: unknown, bytes: unknown): Promise<void> {
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      let checked: Awaited<ReturnType<typeof validateSnapshotObject>>;
      try {
        checked = await interruptible(
          validateSnapshotObject(descriptor, bytes),
          signal,
        );
      } catch (error) {
        if (
          !signal.aborted &&
          error instanceof DomainError &&
          error.code === "invalid_input"
        )
          throw error;
        throw new DomainError("transport_outcome_unknown");
      }
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      const object = {
        generationId: checked.descriptor.generationId,
        id: checked.descriptor.id,
      };
      const request = backupStorageRequest(
        exchange.projectReference,
        "upload",
        object,
      );
      const reply = await exchange.send({
        ...request,
        body: checked.ciphertext,
        contentType: "application/octet-stream",
        immutableUpload: true,
      });
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      requireBackupUploadReply(object, reply.body);
    },
    async inspect(input: unknown) {
      const parsed = snapshotUploadDescriptorSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("invalid_input");
      const descriptor = parsed.data;
      const request = backupStorageRequest(exchange.projectReference, "read", {
        generationId: descriptor.generationId,
        id: descriptor.id,
      });
      const reply = await exchange.send(request);
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      if (reply.status !== 200) {
        if (backupStorageAbsent(reply.status, reply.body))
          return { state: "absent" as const };
        throw new DomainError("transport_outcome_unknown");
      }
      try {
        const checked = await interruptible(
          validateSnapshotObject(descriptor, reply.body),
          signal,
        );
        if (signal.aborted) throw new DomainError("transport_outcome_unknown");
        return {
          state: "verified" as const,
          ciphertextBytes: checked.ciphertext.byteLength,
          ciphertextSha256: checked.descriptor.ciphertextSha256,
        };
      } catch (error) {
        if (
          !signal.aborted &&
          error instanceof DomainError &&
          error.code === "invalid_input"
        )
          return { state: "corrupt" as const };
        throw new DomainError("transport_outcome_unknown");
      }
    },
  };
}
