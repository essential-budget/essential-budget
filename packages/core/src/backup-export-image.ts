import { imageVerificationSchema } from "./files.js";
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
  if (!parsed.success) throw new DomainError("invalid_image");
  const bytes = await validateCapturedImageBytes(
    { objectId: parsed.data.objectId, metadata: parsed.data.metadata },
    input,
  );
  return { reference: parsed.data, bytes };
}

/** Snapshot the bytes of an already confirmed image and verify its exact captured
 * metadata. This does not confirm a new image or grant access to an object. */
export async function validateCapturedImageBytes(
  reference: unknown,
  input: unknown,
): Promise<Uint8Array<ArrayBuffer>> {
  const parsed = imageVerificationSchema.safeParse(reference);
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
  try {
    imageContainerFormat(bytes, parsed.data.metadata.mimeType);
    if ((await portableBytesSha256(bytes)) !== parsed.data.metadata.sha256)
      throw new DomainError("invalid_image");
    return bytes;
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}

export const backupDownloadReferenceSchema = z.union([
  backupCipherReferenceSchema,
  backupImageReferenceSchema,
]);
export type BackupDownloadReference = z.infer<
  typeof backupDownloadReferenceSchema
>;
