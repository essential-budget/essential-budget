import { countSchema, DomainError } from "./primitives.js";
import {
  archiveStorageChunkBytes,
  archiveStorageFootprint,
  archiveStorageMarginBytes,
} from "./archive-storage.js";
import { archiveOwnerMaxBytes } from "./archive-job-files.js";

export const archiveSelectionReceiptBytes = 64;

/** Staging stores the selected bytes and one hexadecimal SHA-256 per fixed range.
 * This is an IO receipt, not authentication of an untrusted recovery archive. */
export function planArchiveSelection(input: unknown) {
  const bytes = countSchema.positive().parse(input);
  const chunks = Math.ceil(bytes / archiveStorageChunkBytes);
  const receiptsBytes = chunks * archiveSelectionReceiptBytes;
  const storageBytes = archiveStorageFootprint({
    destination: "origin",
    archiveBytes: bytes,
    directoryBytes: receiptsBytes,
    otherTemporaryBytes: archiveOwnerMaxBytes,
  });
  countSchema.parse(storageBytes + archiveStorageMarginBytes);
  return Object.freeze({ bytes, chunks, receiptsBytes, storageBytes });
}

/** Fixed sequential ranges keep receipt offsets exact without an in-memory index. */
export function nextArchiveSelectionRange(bytes: number, offset: number) {
  countSchema.positive().parse(bytes);
  countSchema.parse(offset);
  if (offset > bytes) throw new DomainError("invalid_input");
  if (offset === bytes) return null;
  if (offset % archiveStorageChunkBytes !== 0)
    throw new DomainError("invalid_input");
  return {
    offset,
    length: Math.min(archiveStorageChunkBytes, bytes - offset),
    receiptOffset:
      (offset / archiveStorageChunkBytes) * archiveSelectionReceiptBytes,
  };
}
