import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { portableCipherMaxBytes } from "./portable-manifest.js";
import {
  portableZipCentralMaxBytes,
  portableZipDescriptorBytes,
  portableZipEndBytes,
  portableZipHeaderMaxBytes,
  portableZipLocalBytes,
  type PortableZipDirectory,
  type PortableZipEntry,
} from "./portable-zip.js";

// A virtual reader exposes at most one already-bounded entry and its small tail.
export const portableZipRangeMaxBytes =
  portableCipherMaxBytes +
  portableZipHeaderMaxBytes +
  portableZipDescriptorBytes +
  portableZipCentralMaxBytes +
  portableZipEndBytes;
const rangeSchema = z.strictObject({
  offset: countSchema,
  length: countSchema.max(portableZipRangeMaxBytes),
});
export type PortableZipRange = z.infer<typeof rangeSchema>;

export function requirePortableZipRange(
  value: unknown,
  total: number,
): PortableZipRange {
  const range = rangeSchema.parse(value);
  countSchema.parse(total);
  if (
    !Number.isSafeInteger(range.offset + range.length) ||
    range.offset + range.length > total
  )
    throw new DomainError("recovery_invalid");
  return range;
}

/** IO results must be exact private byte copies, including subview boundaries. */
export function capturePortableZipRange(
  input: unknown,
  expected: number,
): Uint8Array<ArrayBuffer> {
  countSchema.max(portableZipRangeMaxBytes).parse(expected);
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength !== expected
  )
    throw new DomainError("recovery_invalid");
  return new Uint8Array(
    input.buffer,
    input.byteOffset,
    input.byteLength,
  ).slice();
}

const cursorSchema = z.strictObject({
  entries: countSchema,
  local: countSchema,
  central: countSchema,
});
export type PortableZipCursor = z.infer<typeof cursorSchema>;

/** Call only with a directory verified against the immutable source's full size. */
export function advancePortableZipCursor(
  value: unknown,
  directory: PortableZipDirectory,
  entry: PortableZipEntry,
  centralBytes: number,
): PortableZipCursor {
  const cursor = cursorSchema.parse(value);
  const localBytes = portableZipLocalBytes(entry);
  countSchema.min(73).max(portableZipCentralMaxBytes).parse(centralBytes);
  const next = cursorSchema.parse({
    entries: cursor.entries + 1,
    local: cursor.local + localBytes,
    central: cursor.central + centralBytes,
  });
  if (
    entry.offset !== cursor.local ||
    cursor.central < directory.offset ||
    next.local > directory.offset ||
    next.central > directory.offset + directory.bytes ||
    next.entries > directory.entries
  )
    throw new DomainError("recovery_invalid");
  return next;
}

export function completePortableZipCursor(
  value: unknown,
  directory: PortableZipDirectory,
): void {
  const cursor = cursorSchema.parse(value);
  if (
    cursor.entries !== directory.entries ||
    cursor.local !== directory.offset ||
    cursor.central !== directory.offset + directory.bytes
  )
    throw new DomainError("recovery_invalid");
}

/** Split a bounded virtual request into source bytes and a caller-owned tail. */
export function planPortableZipView(
  entry: PortableZipEntry,
  tailBytes: number,
  value: unknown,
) {
  const localBytes = portableZipLocalBytes(entry);
  countSchema
    .min(171)
    .max(portableZipCentralMaxBytes + portableZipEndBytes)
    .parse(tailBytes);
  const range = requirePortableZipRange(value, localBytes + tailBytes);
  const sourceBytes = Math.max(
    0,
    Math.min(range.length, localBytes - range.offset),
  );
  const fromTail = Math.max(0, range.offset - localBytes);
  return {
    length: range.length,
    source: {
      offset: entry.offset + Math.min(range.offset, localBytes),
      length: sourceBytes,
    },
    tail: {
      offset: fromTail,
      length: range.length - sourceBytes,
      destination: sourceBytes,
    },
  };
}
