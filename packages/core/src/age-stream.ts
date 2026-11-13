import { countSchema, DomainError } from "./primitives.js";

export const ageStreamChunkBytes = 65536;
export const ageX25519HeaderBytes = 168;
const nonceBytes = 16;
const tagBytes = 16;

/** Exact single-recipient age framing, without a document-size quota. */
export function ageX25519CiphertextSize(plaintextBytes: number): number {
  countSchema.parse(plaintextBytes);
  const result =
    ageX25519HeaderBytes +
    nonceBytes +
    plaintextBytes +
    tagBytes * Math.max(1, Math.ceil(plaintextBytes / ageStreamChunkBytes));
  if (!Number.isSafeInteger(result)) throw new DomainError("invalid_input");
  return result;
}

/** Emitted full frames prove consumption of plaintext, not authentication of a file. */
export function ageStreamConsumedPlaintext(ciphertextBytes: number): number {
  countSchema.parse(ciphertextBytes);
  return (
    Math.floor(
      Math.max(0, ciphertextBytes - ageX25519HeaderBytes - nonceBytes) /
        (ageStreamChunkBytes + tagBytes),
    ) * ageStreamChunkBytes
  );
}

/** Own canonical header preflight is structural, never proof of authentication. */
export function requireAgeX25519Header(input: unknown): void {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength !== ageX25519HeaderBytes ||
    !/^age-encryption\.org\/v1\n-> X25519 [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n--- [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n$/.test(
      new TextDecoder().decode(input),
    )
  )
    throw new DomainError("invalid_input");
}

/** Capture one nonempty processing unit before asynchronous encryption. */
export function captureAgePlaintextChunk(
  input: unknown,
): Uint8Array<ArrayBuffer> {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength === 0 ||
    input.byteLength > ageStreamChunkBytes
  )
    throw new DomainError("invalid_input");
  return new Uint8Array(input);
}
