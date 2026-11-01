import { backupCipherReferenceSchema } from "./backup-object.js";
import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { imageMetadataSchema, imageContainerFormat } from "./images.js";
import { portableBytesSha256 } from "./portable-cipher.js";

/** Metadata must first be bound to a confirmed captured image by the authorized SQL predicate. */
export const backupImageReferenceSchema = z.strictObject({
  operation: z.literal("image"),
  generationId: uuidSchema,
  objectId: uuidSchema,
  metadata: imageMetadataSchema,
});
export type BackupImageReference = z.infer<typeof backupImageReferenceSchema>;

/** Verify an identical copy of already-decoded immutable image bytes; this never confirms a new image. */
export async function validateCapturedBackupImage(
  reference: unknown,
  input: unknown,
) {
  const parsed = backupImageReferenceSchema.safeParse(reference);
  if (
    !parsed.success ||
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength !== parsed.data.metadata.byteSize
  )
    throw new DomainError("invalid_image");
  const bytes = new Uint8Array(
    input.buffer,
    input.byteOffset,
    input.byteLength,
  ).slice();
  imageContainerFormat(bytes, parsed.data.metadata.mimeType);
  if ((await portableBytesSha256(bytes)) !== parsed.data.metadata.sha256)
    throw new DomainError("invalid_image");
  return { reference: parsed.data, bytes };
}

export const backupDownloadReferenceSchema = z.union([
  backupCipherReferenceSchema,
  backupImageReferenceSchema,
]);
export type BackupDownloadReference = z.infer<
  typeof backupDownloadReferenceSchema
>;
