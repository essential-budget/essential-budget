import { z } from "zod";
import { ageX25519CiphertextSize } from "./age-stream.js";
import { countSchema, DomainError, instantSchema } from "./primitives.js";
import {
  recoveryIdentityMaxBytes,
  recoveryKeyMaterialSchema,
} from "./recovery-keys.js";

// One bounded metadata record, independent of document length or row count.
export const reportManifestMaxBytes = 65536;
export const reportArchiveFilename = "essential-budget-report.zip";
export const reportArchiveNames = [
  "key.age",
  "manifest.age",
  "document.age",
] as const;
const documentKind = z.enum(["csv", "xlsx", "pdf"]);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const reportDocumentMetadataSchema = z.strictObject({
  kind: documentKind,
  title: z.string().min(1).max(reportManifestMaxBytes),
});
const document = reportDocumentMetadataSchema
  .extend({
    plaintextBytes: countSchema.positive(),
    plaintextSha256: digest,
    ciphertextBytes: countSchema.positive(),
    ciphertextSha256: digest,
  })
  .refine((value) => {
    try {
      return (
        value.ciphertextBytes === ageX25519CiphertextSize(value.plaintextBytes)
      );
    } catch {
      return false;
    }
  });
export const reportManifestSchema = z.strictObject({
  format: z.literal("essential-budget-report-v1"),
  createdAt: instantSchema,
  key: recoveryKeyMaterialSchema.pick({
    keyId: true,
    recipient: true,
    identitySha256: true,
  }),
  document,
});

/** Derived output names never interpolate private titles or untrusted paths. */
export function reportDocumentType(input: unknown) {
  const kind = documentKind.parse(input);
  const mediaTypes = {
    csv: "text/csv; charset=utf-8",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pdf: "application/pdf",
  };
  return { filename: `report.${kind}`, mediaType: mediaTypes[kind] };
}

/** Encrypted callers use only this canonical bounded metadata representation. */
export function encodeReportManifest(input: unknown): Uint8Array<ArrayBuffer> {
  const value = reportManifestSchema.parse(input);
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.byteLength > reportManifestMaxBytes)
    throw new DomainError("invalid_input");
  return bytes;
}
export function decodeReportManifest(input: unknown) {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength === 0 ||
    input.byteLength > reportManifestMaxBytes
  )
    throw new DomainError("recovery_invalid");
  try {
    const bytes = new Uint8Array(input);
    const value = reportManifestSchema.parse(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      ) as unknown,
    );
    const canonical = encodeReportManifest(value);
    if (
      bytes.length !== canonical.length ||
      bytes.some((byte, index) => byte !== canonical[index])
    )
      throw new DomainError("recovery_invalid");
    return value;
  } catch {
    throw new DomainError("recovery_invalid");
  }
}

/** The report profile admits only three opaque stored files, never ZIP encryption or links. */
export const reportArchiveEntrySchema = z
  .strictObject({
    name: z.enum(reportArchiveNames),
    compressionMethod: z.literal(0),
    encrypted: z.literal(false),
    directory: z.literal(false),
    symlink: z.literal(false),
    compressedBytes: countSchema.positive(),
    uncompressedBytes: countSchema.positive(),
  })
  .refine(
    (entry) =>
      entry.compressedBytes === entry.uncompressedBytes &&
      (entry.name === "key.age"
        ? entry.uncompressedBytes <= recoveryIdentityMaxBytes
        : entry.name === "manifest.age"
          ? entry.uncompressedBytes <=
            ageX25519CiphertextSize(reportManifestMaxBytes)
          : entry.uncompressedBytes >= ageX25519CiphertextSize(1)),
  );

const hashedBytes = z.strictObject({
  bytes: countSchema.positive(),
  sha256: digest,
});
/** Ephemeral readback facts, kept by the exclusive archive owner until delivery. */
export const reportArchiveReceiptSchema = z
  .strictObject({
    bytes: countSchema.positive(),
    sha256: digest,
    key: hashedBytes.extend({
      bytes: countSchema.positive().max(recoveryIdentityMaxBytes),
    }),
    manifest: hashedBytes.extend({
      bytes: countSchema
        .positive()
        .max(ageX25519CiphertextSize(reportManifestMaxBytes)),
    }),
    document: hashedBytes.extend({
      bytes: countSchema.min(ageX25519CiphertextSize(1)),
    }),
  })
  .refine(
    (receipt) =>
      // Three fixed headers/descriptors (253), central records (229), end (98).
      receipt.bytes ===
      receipt.key.bytes + receipt.manifest.bytes + receipt.document.bytes + 580,
  );
