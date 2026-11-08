import { DomainError } from "./primitives.js";
import {
  portableManifestSchema,
  portablePartMaxBytes,
  type PortablePart,
} from "./portable-manifest.js";
import { imageMetadataSchema } from "./images.js";

/** Bounded strict UTF-8 JSON only; callers authenticate ciphertext first. */
export function parsePortableJson(bytes: Uint8Array): unknown {
  if (bytes.byteLength < 1 || bytes.byteLength > portablePartMaxBytes)
    throw new DomainError("recovery_invalid");
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
  ) as unknown;
}

export function requirePortableRecoveryRoot(
  input: unknown,
  recipient: string,
  identitySha256: string,
  entries: number,
) {
  const manifest = portableManifestSchema.parse(input);
  if (
    manifest.key.recipient !== recipient ||
    manifest.key.identitySha256 !== identitySha256 ||
    2 + manifest.pageCount + manifest.partCount !== entries
  )
    throw new DomainError("recovery_invalid");
  return manifest;
}

/** A trusted bounded pixel decoder must supply actual metadata, never just headers. */
export function requirePortableRecoveryImage(
  part: Extract<PortablePart, { kind: "image" }>,
  input: unknown,
): void {
  const actual = imageMetadataSchema.parse(input),
    expected = part.metadata;
  if (
    actual.mimeType !== expected.mimeType ||
    actual.byteSize !== expected.byteSize ||
    actual.sha256 !== expected.sha256 ||
    actual.width !== expected.width ||
    actual.height !== expected.height
  )
    throw new DomainError("recovery_invalid");
}
