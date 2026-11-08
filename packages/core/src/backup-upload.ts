import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { snapshotCursorSchema, snapshotPartSchema } from "./backup-snapshot.js";
import {
  portablePartMaxBytes,
  type PortablePart,
} from "./portable-manifest.js";
import { portableCiphertextSize } from "./portable-cipher.js";
import type { SnapshotAssembly } from "./backup-part.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const snapshotUploadDescriptorSchema = z
  .strictObject({
    id: uuidSchema,
    generationId: uuidSchema,
    entity: snapshotPartSchema.shape.entity.exclude(["attribution"]),
    offset: countSchema,
    rows: countSchema.max(2048),
    start: snapshotCursorSchema,
    next: snapshotCursorSchema.nullable(),
    plaintextBytes: countSchema.positive().max(portablePartMaxBytes),
    plaintextSha256: digest,
    ciphertextBytes: countSchema.min(201).max(4195512),
    ciphertextSha256: digest,
  })
  .refine(
    (value) =>
      value.plaintextBytes >= 1 &&
      value.plaintextBytes <= portablePartMaxBytes &&
      value.ciphertextBytes === portableCiphertextSize(value.plaintextBytes) &&
      Number.isSafeInteger(value.offset + value.plaintextBytes),
  );
export type SnapshotUploadDescriptor = z.infer<
  typeof snapshotUploadDescriptorSchema
>;

type EncryptionReceipt = Pick<
  PortablePart,
  "plaintextBytes" | "plaintextSha256" | "ciphertextBytes" | "ciphertextSha256"
>;
/** Bind the opaque upload identity to completed preparation, never to caller-selected source fields. */
export function createSnapshotUploadDescriptor(
  id: string,
  assembly: SnapshotAssembly,
  encrypted: EncryptionReceipt,
): SnapshotUploadDescriptor {
  if (
    !assembly.stopped ||
    assembly.entity === null ||
    assembly.bytes !== encrypted.plaintextBytes
  )
    throw new DomainError("invalid_input");
  const result = snapshotUploadDescriptorSchema.safeParse({
    id,
    generationId: assembly.context.generationId,
    entity: assembly.entity,
    offset: assembly.offset,
    rows: assembly.rows,
    start: assembly.start,
    next: assembly.next,
    plaintextBytes: encrypted.plaintextBytes,
    plaintextSha256: encrypted.plaintextSha256,
    ciphertextBytes: encrypted.ciphertextBytes,
    ciphertextSha256: encrypted.ciphertextSha256,
  });
  if (!result.success) throw new DomainError("invalid_input");
  return result.data;
}
