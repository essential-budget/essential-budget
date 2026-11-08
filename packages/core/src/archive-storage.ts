import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import {
  capturePortableZipRange,
  portableZipRangeMaxBytes,
} from "./portable-zip-read.js";

export const archiveStorageChunkBytes = 256 * 1024;
export const archiveStorageMarginBytes = 16 * 1024 * 1024;
const footprintSchema = z.strictObject({
  destination: z.enum(["origin", "external"]),
  archiveBytes: countSchema,
  directoryBytes: countSchema,
  otherTemporaryBytes: countSchema,
});

/** Planned additional origin storage; external destinations have separate IO checks. */
export function archiveStorageFootprint(input: unknown): number {
  const value = footprintSchema.parse(input);
  const total =
    (value.destination === "origin" ? value.archiveBytes : 0) +
    value.directoryBytes +
    value.otherTemporaryBytes;
  if (!Number.isSafeInteger(total)) throw new DomainError("invalid_input");
  return total;
}

const estimateSchema = z.object({
  quota: z.number().finite().nonnegative(),
  usage: z.number().finite().nonnegative(),
});
/** Advisory only. Actual partial writes, quota failures and readback stay mandatory. */
export function evaluateArchiveStorage(
  estimate: unknown,
  additionalBytes: number,
): "available" | "unknown" | "insufficient" {
  const required =
    countSchema.parse(additionalBytes) + archiveStorageMarginBytes;
  if (!Number.isSafeInteger(required)) throw new DomainError("invalid_input");
  if (estimate === null) return "unknown";
  const parsed = estimateSchema.safeParse(estimate);
  if (!parsed.success) return "insufficient";
  return parsed.data.quota - parsed.data.usage >= required
    ? "available"
    : "insufficient";
}

/** Prove append arithmetic before issuing the first write. No total-file quota. */
export function archiveAppendEnd(offset: number, bytes: number): number {
  countSchema.parse(offset);
  countSchema.max(portableZipRangeMaxBytes).parse(bytes);
  const end = offset + bytes;
  if (!Number.isSafeInteger(end)) throw new DomainError("invalid_input");
  return end;
}

const progressSchema = z.strictObject({
  offset: countSchema,
  requested: countSchema.positive().max(archiveStorageChunkBytes),
  written: countSchema.positive(),
  size: countSchema,
});
/** A positive partial write must match the actual append-only file size exactly. */
export function requireArchiveWriteProgress(input: unknown): number {
  const value = progressSchema.parse(input);
  const maximum = archiveAppendEnd(value.offset, value.requested);
  const end = value.offset + value.written;
  if (end > maximum || value.size !== end)
    throw new DomainError("recovery_failed");
  return end;
}

/** Copy one bounded IO unit before yielding; the whole archive is never captured. */
export function captureArchiveStorageBytes(
  input: unknown,
): Uint8Array<ArrayBuffer> {
  if (!(input instanceof Uint8Array)) throw new DomainError("invalid_input");
  return capturePortableZipRange(input, input.byteLength);
}

/** Map storage failures without exposing native paths or arbitrary diagnostics. */
export function archiveStorageFailure(
  input: unknown,
): "recovery_memory" | "recovery_storage" | "recovery_failed" {
  if (input instanceof RangeError) return "recovery_memory";
  return z.object({ name: z.literal("QuotaExceededError") }).safeParse(input)
    .success
    ? "recovery_storage"
    : "recovery_failed";
}

const readProgressSchema = z.strictObject({
  requested: countSchema.positive().max(archiveStorageChunkBytes),
  read: countSchema.positive(),
});
/** Native reads may be partial; zero progress or an oversized count cannot be accepted. */
export function requireArchiveReadProgress(input: unknown): number {
  const value = readProgressSchema.parse(input);
  if (value.read > value.requested) throw new DomainError("recovery_failed");
  return value.read;
}
