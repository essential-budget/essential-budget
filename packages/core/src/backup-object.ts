import { DomainError } from "./primitives.js";
import { snapshotUploadDescriptorSchema } from "./backup-upload.js";
import {
  inspectPortableCiphertext,
  portableBytesSha256,
} from "./portable-cipher.js";

/** Validate actual owned ciphertext against an immutable reservation; never infer recovery from metadata alone. */
export async function validateSnapshotObject(
  descriptor: unknown,
  input: unknown,
) {
  const parsed = snapshotUploadDescriptorSchema.safeParse(descriptor);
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
