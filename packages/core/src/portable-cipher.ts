import { DomainError } from "./primitives.js";
import { portablePartMaxBytes } from "./portable-manifest.js";
import { recoveryRecipientSchema } from "./recovery-keys.js";
import { z } from "zod";
import {
  ageStreamChunkBytes,
  ageX25519HeaderBytes,
  ageX25519CiphertextSize,
  requireAgeX25519Header,
} from "./age-stream.js";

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
const headerBytes = ageX25519HeaderBytes;
const nonceBytes = 16;
const tagBytes = 16;
const chunkBytes = ageStreamChunkBytes;

export function portableCiphertextSize(plaintextBytes: number): number {
  if (
    !Number.isSafeInteger(plaintextBytes) ||
    plaintextBytes < 1 ||
    plaintextBytes > portablePartMaxBytes
  )
    throw new DomainError("invalid_input");
  return ageX25519CiphertextSize(plaintextBytes);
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
  requireAgeX25519Header(bytes.subarray(0, headerBytes));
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
