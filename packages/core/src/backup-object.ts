import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
import { snapshotUploadDescriptorSchema } from "./backup-upload.js";
import {
  inspectPortableCiphertext,
  portableBytesSha256,
} from "./portable-cipher.js";

/** Metadata for catalog ciphertext, without pretending it is an entity-data part. */
export const backupCipherReferenceSchema = z.strictObject({
  id: uuidSchema,
  generationId: uuidSchema,
  ciphertextBytes: countSchema.min(201).max(4195512),
  ciphertextSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type BackupCipherReference = z.infer<typeof backupCipherReferenceSchema>;

export const backupObjectDescriptorSchema = z.union([
  snapshotUploadDescriptorSchema,
  backupCipherReferenceSchema,
]);

/** Validate actual owned ciphertext against an immutable reservation; never infer recovery from metadata alone. */
export async function validateBackupObject(
  descriptor: unknown,
  input: unknown,
) {
  const parsed = backupObjectDescriptorSchema.safeParse(descriptor);
  if (
    !parsed.success ||
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength !== parsed.data.ciphertextBytes
  )
    throw new DomainError("invalid_input");
  // Copy before the first await so caller changes cannot alter checked/uploaded bytes.
  const ciphertext = new Uint8Array(input);
  inspectPortableCiphertext(ciphertext);
  if ((await portableBytesSha256(ciphertext)) !== parsed.data.ciphertextSha256)
    throw new DomainError("invalid_input");
  return { descriptor: parsed.data, ciphertext };
}

const inspectionSchema = z.union([
  z.strictObject({ state: z.enum(["absent", "corrupt"]) }),
  z.strictObject({
    state: z.literal("verified"),
    ciphertextBytes: countSchema.min(201).max(4195512),
    ciphertextSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
export function requireBackupInspection(
  input: unknown,
  expected: Pick<BackupCipherReference, "ciphertextBytes" | "ciphertextSha256">,
) {
  const checked = inspectionSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const result = checked.data;
  if (
    result.state === "verified" &&
    (result.ciphertextBytes !== expected.ciphertextBytes ||
      result.ciphertextSha256 !== expected.ciphertextSha256)
  )
    throw new DomainError("invalid_input");
  return result;
}

const cipherObjectIdentitySchema = z.strictObject({
  generationId: uuidSchema,
  id: uuidSchema,
});
/** Canonical opaque Storage key shared by service writes and authorized user reads. */
export function backupCipherObjectKey(input: unknown): string {
  const parsed = cipherObjectIdentitySchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return `${parsed.data.generationId}/${parsed.data.id}.age`;
}
