import { DomainError } from "@essential-budget/core/primitives";
import {
  imageDigestHex,
  imageContainerFormat,
} from "@essential-budget/core/images";
import { interruptible } from "../async-request.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { backupStorageAbsent } from "./backup-storage-policy.js";
import {
  restoreImageWorkSchema,
  requireRestoreImageWork,
} from "@essential-budget/core/portable-restore-image";
import {
  restoreImageStorageRequest,
  requireRestoreImageUploadReply,
} from "./restore-image-storage-policy.js";
export function createHostedRestoreImageStorage(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  const workFor = (input: unknown) => {
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    const parsed = restoreImageWorkSchema.safeParse(input);
    if (!parsed.success) throw new DomainError("invalid_input");
    return requireRestoreImageWork(parsed.data, parsed.data, effects.now());
  };
  return {
    async read(input: unknown): Promise<Uint8Array<ArrayBuffer> | null> {
      const work = workFor(input),
        request = restoreImageStorageRequest(
          exchange.projectReference,
          "read",
          work,
        );
      const reply = await exchange.send(request);
      workFor(work);
      if (reply.status === 200) {
        if (
          !(reply.body instanceof Uint8Array) ||
          !(reply.body.buffer instanceof ArrayBuffer) ||
          reply.body.byteLength !== work.metadata.byteSize
        )
          throw new DomainError("invalid_image");
        return new Uint8Array(
          reply.body.buffer,
          reply.body.byteOffset,
          reply.body.byteLength,
        ).slice();
      }
      if (backupStorageAbsent(reply.status, reply.body)) return null;
      throw new DomainError("transport_outcome_unknown");
    },
    async upload(input: unknown, value: unknown): Promise<void> {
      const work = workFor(input);
      if (
        !(value instanceof Uint8Array) ||
        !(value.buffer instanceof ArrayBuffer) ||
        value.byteLength !== work.metadata.byteSize
      )
        throw new DomainError("invalid_image");
      const bytes = new Uint8Array(
        value.buffer,
        value.byteOffset,
        value.byteLength,
      ).slice();
      imageContainerFormat(bytes, work.metadata.mimeType);
      const hash = await interruptible(
        crypto.subtle.digest("SHA-256", bytes),
        signal,
      );
      workFor(work);
      if (imageDigestHex(new Uint8Array(hash)) !== work.metadata.sha256)
        throw new DomainError("invalid_image");
      const request = restoreImageStorageRequest(
        exchange.projectReference,
        "upload",
        work,
      );
      const reply = await exchange.send({
        ...request,
        body: bytes,
        contentType: work.metadata.mimeType,
        immutableUpload: true,
      });
      workFor(work);
      requireRestoreImageUploadReply(work, reply.body);
    },
  };
}
