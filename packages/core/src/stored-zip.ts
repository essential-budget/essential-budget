import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";

// Bounded structural records for the stored ZIP64 profile. Entry CRC stays with
// the ZIP library; whole-archive uniqueness and completeness belong in staging.
export const storedZipEndBytes = 98;
export const storedZipCentralMaxBytes = 114;
export const storedZipHeaderMaxBytes = 90;
export const storedZipDescriptorBytes = 24;
const max32 = 0xffffffff;
const max16 = 0xffff;
const directorySchema = z
  .strictObject({
    entries: countSchema.positive(),
    offset: countSchema.positive(),
    bytes: countSchema.positive(),
  })
  .refine((value) =>
    Number.isSafeInteger(value.offset + value.bytes + storedZipEndBytes),
  );
export type StoredZipDirectory = z.infer<typeof directorySchema>;
const entrySchema = z
  .strictObject({
    name: z.string().regex(/^[a-z0-9.-]{7,40}$/),
    bytes: countSchema.positive(),
    offset: countSchema,
    crc32: countSchema.max(max32),
    time: countSchema.max(max16),
    date: countSchema.max(max16),
  })
  .refine((value) =>
    Number.isSafeInteger(
      value.offset +
        50 +
        value.name.length +
        value.bytes +
        storedZipDescriptorBytes,
    ),
  );
export type StoredZipEntry = z.infer<typeof entrySchema>;

export function storedZipView(
  input: unknown,
  min: number,
  max: number,
): DataView {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength < min ||
    input.byteLength > max
  )
    throw new DomainError("recovery_invalid");
  return new DataView(input.buffer, input.byteOffset, input.byteLength);
}
function fixed(
  view: DataView,
  fields: readonly (readonly [number, 2 | 4, number])[],
): void {
  if (
    fields.some(
      ([at, width, value]) =>
        (width === 2 ? view.getUint16(at, true) : view.getUint32(at, true)) !==
        value,
    )
  )
    throw new DomainError("recovery_invalid");
}
function uint64(view: DataView, at: number): number {
  return countSchema.parse(Number(view.getBigUint64(at, true)));
}
export function requireStoredZipEntry(value: unknown): StoredZipEntry {
  return entrySchema.parse(value);
}

/** Encode only the fixed end records; the library writes entry bodies and CRCs. */
export function encodeStoredZipEnd(value: unknown): Uint8Array<ArrayBuffer> {
  const { entries, offset, bytes } = directorySchema.parse(value);
  const output = new Uint8Array(storedZipEndBytes),
    view = new DataView(output.buffer);
  view.setUint32(0, 0x06064b50, true);
  view.setBigUint64(4, 44n, true);
  view.setUint16(12, 45, true);
  view.setUint16(14, 45, true);
  view.setBigUint64(24, BigInt(entries), true);
  view.setBigUint64(32, BigInt(entries), true);
  view.setBigUint64(40, BigInt(bytes), true);
  view.setBigUint64(48, BigInt(offset), true);
  view.setUint32(56, 0x07064b50, true);
  view.setBigUint64(64, BigInt(offset + bytes), true);
  view.setUint32(72, 1, true);
  view.setUint32(76, 0x06054b50, true);
  view.setUint16(84, max16, true);
  view.setUint16(86, max16, true);
  view.setUint32(88, max32, true);
  view.setUint32(92, max32, true);
  return output;
}

/** Read exactly the final 98 bytes. No trailing bytes, comments or split disks. */
export function inspectStoredZipEnd(
  input: unknown,
  archiveBytes: number,
): StoredZipDirectory {
  const view = storedZipView(input, storedZipEndBytes, storedZipEndBytes);
  fixed(view, [
    [0, 4, 0x06064b50],
    [4, 4, 44],
    [8, 4, 0],
    [12, 2, 45],
    [14, 2, 45],
    [16, 4, 0],
    [20, 4, 0],
    [56, 4, 0x07064b50],
    [60, 4, 0],
    [72, 4, 1],
    [76, 4, 0x06054b50],
    [80, 2, 0],
    [82, 2, 0],
    [84, 2, max16],
    [86, 2, max16],
    [88, 4, max32],
    [92, 4, max32],
    [96, 2, 0],
  ]);
  const directory = directorySchema.parse({
    entries: uint64(view, 24),
    bytes: uint64(view, 40),
    offset: uint64(view, 48),
  });
  if (
    uint64(view, 32) !== directory.entries ||
    uint64(view, 64) !== directory.offset + directory.bytes ||
    archiveBytes !== directory.offset + directory.bytes + storedZipEndBytes
  )
    throw new DomainError("recovery_invalid");
  return directory;
}

/** Inspect only the fixed prefix before requesting one bounded central record. */
export function storedZipCentralBytes(input: unknown): number {
  const view = storedZipView(input, 46, 46);
  fixed(view, [
    [0, 4, 0x02014b50],
    [4, 2, 20],
    [6, 2, 45],
    [8, 2, 8],
    [10, 2, 0],
    [20, 4, max32],
    [24, 4, max32],
    [32, 2, 0],
    [34, 2, 0],
    [36, 2, 0],
    [38, 4, 0],
  ]);
  const nameBytes = view.getUint16(28, true),
    extraBytes = view.getUint16(30, true);
  const storedOffset = view.getUint32(42, true),
    large = storedOffset === max32;
  if (nameBytes < 7 || nameBytes > 40 || extraBytes !== (large ? 28 : 20))
    throw new DomainError("recovery_invalid");
  return 46 + nameBytes + extraBytes;
}

/** Read one bounded central record from the approved writer's ZIP64 profile. */
export function inspectStoredZipCentral(input: unknown): StoredZipEntry {
  const view = storedZipView(input, 73, storedZipCentralMaxBytes);
  if (
    storedZipCentralBytes(new Uint8Array(view.buffer, view.byteOffset, 46)) !==
    view.byteLength
  )
    throw new DomainError("recovery_invalid");
  const nameBytes = view.getUint16(28, true),
    extraBytes = view.getUint16(30, true);
  const storedOffset = view.getUint32(42, true),
    large = storedOffset === max32;
  const extra = 46 + nameBytes;
  fixed(view, [
    [extra, 2, 1],
    [extra + 2, 2, extraBytes - 4],
  ]);
  const name = new TextDecoder("utf-8", { fatal: true }).decode(
    new Uint8Array(view.buffer, view.byteOffset + 46, nameBytes),
  );
  const entry = requireStoredZipEntry({
    name,
    bytes: uint64(view, extra + 4),
    offset: large ? uint64(view, extra + 20) : storedOffset,
    crc32: view.getUint32(16, true),
    time: view.getUint16(12, true),
    date: view.getUint16(14, true),
  });
  if (
    uint64(view, extra + 12) !== entry.bytes ||
    (large && entry.offset < max32)
  )
    throw new DomainError("recovery_invalid");
  return entry;
}

/** Require an exact matching local header and signed ZIP64 descriptor. */
export function inspectStoredZipLocal(
  header: unknown,
  descriptor: unknown,
  value: unknown,
): void {
  const entry = requireStoredZipEntry(value),
    name = new TextEncoder().encode(entry.name);
  const view = storedZipView(header, 50 + name.length, 50 + name.length);
  fixed(view, [
    [0, 4, 0x04034b50],
    [4, 2, 45],
    [6, 2, 8],
    [8, 2, 0],
    [10, 2, entry.time],
    [12, 2, entry.date],
    [14, 4, 0],
    [18, 4, max32],
    [22, 4, max32],
    [26, 2, name.length],
    [28, 2, 20],
    [30 + name.length, 2, 1],
    [32 + name.length, 2, 16],
  ]);
  if (
    name.some((byte, index) => view.getUint8(30 + index) !== byte) ||
    uint64(view, 34 + name.length) !== entry.bytes ||
    uint64(view, 42 + name.length) !== entry.bytes
  )
    throw new DomainError("recovery_invalid");
  const end = storedZipView(
    descriptor,
    storedZipDescriptorBytes,
    storedZipDescriptorBytes,
  );
  fixed(end, [
    [0, 4, 0x08074b50],
    [4, 4, entry.crc32],
  ]);
  if (uint64(end, 8) !== entry.bytes || uint64(end, 16) !== entry.bytes)
    throw new DomainError("recovery_invalid");
}

/** A canonical single-entry view lets the library verify CRC without a full directory. */
export function rebaseStoredZipCentral(
  input: unknown,
): Uint8Array<ArrayBuffer> {
  const entry = inspectStoredZipCentral(input);
  const view = storedZipView(input, 73, storedZipCentralMaxBytes);
  const result = new Uint8Array(
    view.buffer,
    view.byteOffset,
    66 + entry.name.length,
  ).slice();
  const output = new DataView(result.buffer);
  output.setUint32(42, 0, true);
  output.setUint16(30, 20, true);
  output.setUint16(48 + entry.name.length, 16, true);
  return result;
}

/** The exact local region includes the fixed ZIP64 header and signed descriptor. */
export function storedZipLocalBytes(value: unknown): number {
  const entry = requireStoredZipEntry(value);
  return 50 + entry.name.length + entry.bytes + storedZipDescriptorBytes;
}
