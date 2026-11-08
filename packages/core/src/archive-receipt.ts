import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import {
  portableArchiveEntrySchema,
  portableEntryNameSchema,
  portableCipherMaxBytes,
} from "./portable-manifest.js";

/** One technical sidecar record: name length, padded ASCII name, byte count, SHA-256. */
export const archiveReceiptRecordBytes = 81;
const receiptSchema = z.strictObject({
  name: portableEntryNameSchema,
  bytes: countSchema.positive().max(portableCipherMaxBytes),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ArchiveReceipt = z.infer<typeof receiptSchema>;
function receipt(input: unknown): ArchiveReceipt {
  const value = receiptSchema.parse(input);
  portableArchiveEntrySchema.parse({
    name: value.name,
    compressionMethod: 0,
    encrypted: false,
    directory: false,
    symlink: false,
    compressedBytes: value.bytes,
    uncompressedBytes: value.bytes,
  });
  return value;
}
export function archiveReceiptBytesFor(entries: number): number {
  const bytes =
    countSchema.positive().parse(entries) * archiveReceiptRecordBytes;
  if (!Number.isSafeInteger(bytes)) throw new DomainError("invalid_input");
  return bytes;
}
export function encodeArchiveReceipt(input: unknown): Uint8Array<ArrayBuffer> {
  const value = receipt(input),
    output = new Uint8Array(archiveReceiptRecordBytes);
  const name = new TextEncoder().encode(value.name);
  output[0] = name.length;
  output.set(name, 1);
  new DataView(output.buffer).setBigUint64(41, BigInt(value.bytes), true);
  for (let n = 0; n < 32; n++)
    output[49 + n] = Number.parseInt(value.sha256.slice(n * 2, n * 2 + 2), 16);
  return output;
}
export function decodeArchiveReceipt(input: unknown): ArchiveReceipt {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.length !== archiveReceiptRecordBytes
  )
    throw new DomainError("recovery_invalid");
  const bytes = new Uint8Array(input),
    length = bytes[0]!;
  if (
    length < 1 ||
    length > 40 ||
    bytes.subarray(1 + length, 41).some((byte) => byte !== 0)
  )
    throw new DomainError("recovery_invalid");
  return receipt({
    name: new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(1, 1 + length),
    ),
    bytes: Number(new DataView(bytes.buffer).getBigUint64(41, true)),
    sha256: Array.from(bytes.subarray(49), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  });
}
export function matchesArchiveReceipt(
  expected: unknown,
  actual: unknown,
): boolean {
  const stored = receipt(expected),
    observed = receipt(actual);
  return (
    stored.name === observed.name &&
    stored.bytes === observed.bytes &&
    stored.sha256 === observed.sha256
  );
}
