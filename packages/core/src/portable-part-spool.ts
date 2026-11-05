import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import {
  portablePageMaxEntries,
  portablePartMaxBytes,
  portablePartSchema,
} from "./portable-manifest.js";

export const partSpoolPlainMaxBytes = portablePartMaxBytes;
export const partSpoolCipherMaxBytes = partSpoolPlainMaxBytes + 16;
const cipherSize = countSchema.min(17).max(partSpoolCipherMaxBytes);
const positionSchema = z.strictObject({
  generationId: uuidSchema,
  position: countSchema.positive(),
});
export const partSpoolBatchSchema = positionSchema.extend({
  parts: z.array(portablePartSchema).min(1).max(portablePageMaxEntries),
});
export type PartSpoolBatch = z.infer<typeof partSpoolBatchSchema>;

function requireBytes(
  input: unknown,
  minimum: number,
  maximum: number,
): Uint8Array<ArrayBuffer> {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength < minimum ||
    input.byteLength > maximum
  )
    throw new DomainError("recovery_invalid");
  return new Uint8Array(input);
}

/** Every field is bounded by the portable descriptor schema; 256 descriptors fit
 * within one processing unit. Only authenticated ciphertext may enter the spool. */
export function encodePartSpoolBatch(input: unknown): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify(partSpoolBatchSchema.parse(input)),
  );
}
export function decodePartSpoolBatch(
  input: unknown,
  expectation: unknown,
): PartSpoolBatch {
  const bytes = requireBytes(input, 1, partSpoolPlainMaxBytes);
  try {
    const expected = positionSchema.parse(expectation);
    const batch = partSpoolBatchSchema.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
    if (
      batch.generationId !== expected.generationId ||
      batch.position !== expected.position
    )
      throw new DomainError("recovery_invalid");
    return batch;
  } finally {
    bytes.fill(0);
  }
}

/** A fresh key owns one prefix and a never-reused safe integer record sequence. */
export function partSpoolIv(
  prefix: unknown,
  position: number,
): Uint8Array<ArrayBuffer> {
  const checked = requireBytes(prefix, 4, 4);
  const sequence = countSchema.positive().parse(position);
  const iv = new Uint8Array(12);
  iv.set(checked);
  new DataView(iv.buffer).setBigUint64(4, BigInt(sequence));
  return iv;
}
export function partSpoolAad(
  generationId: string,
  position: number,
): Uint8Array<ArrayBuffer> {
  const checked = positionSchema.parse({ generationId, position });
  return new TextEncoder().encode(
    `essential-budget-part-spool-v1\n${checked.generationId}\n${checked.position}`,
  );
}
export function encodePartSpoolLength(
  ciphertextBytes: number,
): Uint8Array<ArrayBuffer> {
  const size = cipherSize.parse(ciphertextBytes),
    result = new Uint8Array(4);
  new DataView(result.buffer).setUint32(0, size, true);
  return result;
}
/** The unauthenticated footer controls only a bounded read. GCM must authenticate
 * that record's expected generation and sequence before metadata is consumed. */
export function locatePartSpoolRecord(end: number, trailer: unknown) {
  countSchema.parse(end);
  const bytes = requireBytes(trailer, 4, 4);
  const ciphertextBytes = cipherSize.parse(
    new DataView(bytes.buffer).getUint32(0, true),
  );
  if (end < ciphertextBytes + 4) throw new DomainError("recovery_invalid");
  return { offset: end - ciphertextBytes - 4, ciphertextBytes };
}
