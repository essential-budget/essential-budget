import { DomainError } from "./primitives.js";
import { portablePartMaxBytes } from "./portable-manifest.js";
import { recoveryRecipientSchema } from "./recovery-keys.js";
import { z } from "zod";

export const portableEncryptionInputSchema = z.strictObject({
  recipient: recoveryRecipientSchema,
  plaintext: z
    .instanceof(Uint8Array)
    .refine(
      (bytes) =>
        bytes.buffer instanceof ArrayBuffer &&
        bytes.byteLength > 0 &&
        bytes.byteLength <= portablePartMaxBytes,
    ),
});
export type PortableEncryptionInput = z.infer<
  typeof portableEncryptionInputSchema
>;

// The own-format version emits exactly one canonical X25519 recipient stanza.
const headerBytes = 168;
const nonceBytes = 16;
const tagBytes = 16;
const chunkBytes = 65536;

export function portableCiphertextSize(plaintextBytes: number): number {
  if (
    !Number.isSafeInteger(plaintextBytes) ||
    plaintextBytes < 1 ||
    plaintextBytes > portablePartMaxBytes
  )
    throw new DomainError("invalid_input");
  return (
    headerBytes +
    nonceBytes +
    plaintextBytes +
    tagBytes * Math.ceil(plaintextBytes / chunkBytes)
  );
}

/** Bounded own-format preflight. Authentication and digest checks remain required. */
export function inspectPortableCiphertext(bytes: Uint8Array): {
  plaintextBytes: number;
  ciphertextBytes: number;
} {
  if (
    bytes.byteLength < portableCiphertextSize(1) ||
    bytes.byteLength > portableCiphertextSize(portablePartMaxBytes)
  )
    throw new DomainError("invalid_input");
  const header = new TextDecoder().decode(bytes.subarray(0, headerBytes));
  if (
    !/^age-encryption\.org\/v1\n-> X25519 [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n--- [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n$/.test(
      header,
    )
  )
    throw new DomainError("invalid_input");
  const payloadBytes = bytes.byteLength - headerBytes - nonceBytes;
  const plaintextBytes =
    payloadBytes - tagBytes * Math.ceil(payloadBytes / (chunkBytes + tagBytes));
  if (portableCiphertextSize(plaintextBytes) !== bytes.byteLength)
    throw new DomainError("invalid_input");
  return { plaintextBytes, ciphertextBytes: bytes.byteLength };
}

/** Deterministic digest for bounded portable work units. */
export async function portableBytesSha256(bytes: Uint8Array): Promise<string> {
  if (
    bytes.byteLength < 1 ||
    bytes.byteLength > portableCiphertextSize(portablePartMaxBytes)
  )
    throw new DomainError("invalid_input");
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
