import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import {
  portableArchiveEntrySchema,
  portableEntryNameSchema,
} from "./portable-manifest.js";
import {
  requireStoredZipEntry,
  storedZipView,
  inspectStoredZipCentral,
  inspectStoredZipLocal,
  rebaseStoredZipCentral,
  storedZipLocalBytes,
  inspectStoredZipEnd as inspectPortableZipEnd,
  storedZipCentralMaxBytes as portableZipCentralMaxBytes,
  storedZipDescriptorBytes as portableZipDescriptorBytes,
  storedZipEndBytes as portableZipEndBytes,
  type StoredZipEntry as PortableZipEntry,
} from "./stored-zip.js";
export {
  encodeStoredZipEnd as encodePortableZipEnd,
  inspectStoredZipEnd as inspectPortableZipEnd,
  storedZipCentralBytes as portableZipCentralBytes,
  storedZipCentralMaxBytes as portableZipCentralMaxBytes,
  storedZipDescriptorBytes as portableZipDescriptorBytes,
  storedZipEndBytes as portableZipEndBytes,
  storedZipHeaderMaxBytes as portableZipHeaderMaxBytes,
  type StoredZipDirectory as PortableZipDirectory,
  type StoredZipEntry as PortableZipEntry,
} from "./stored-zip.js";

/** Backup entry policy remains independent of shared ZIP64 framing. */
function requireEntry(value: unknown): PortableZipEntry {
  const entry = requireStoredZipEntry(value);
  portableArchiveEntrySchema.parse({
    name: entry.name,
    compressionMethod: 0,
    encrypted: false,
    directory: false,
    symlink: false,
    compressedBytes: entry.bytes,
    uncompressedBytes: entry.bytes,
  });
  return entry;
}
export function inspectPortableZipCentral(input: unknown): PortableZipEntry {
  return requireEntry(inspectStoredZipCentral(input));
}
export function inspectPortableZipLocal(
  header: unknown,
  descriptor: unknown,
  value: unknown,
): void {
  inspectStoredZipLocal(header, descriptor, requireEntry(value));
}
export function rebasePortableZipCentral(
  input: unknown,
): Uint8Array<ArrayBuffer> {
  inspectPortableZipCentral(input);
  return rebaseStoredZipCentral(input);
}

const writeInputSchema = z.strictObject({
  name: portableEntryNameSchema,
  offset: countSchema,
  bytes: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.buffer instanceof ArrayBuffer),
});

/** Freeze one bounded ciphertext input before any asynchronous writer operation. */
export function capturePortableZipInput(input: unknown) {
  const value = writeInputSchema.parse(input);
  requireEntry({
    name: value.name,
    offset: value.offset,
    bytes: value.bytes.byteLength,
    crc32: 0,
    time: 0,
    date: 0,
  });
  return {
    name: value.name,
    offset: value.offset,
    bytes: new Uint8Array(
      value.bytes.buffer,
      value.bytes.byteOffset,
      value.bytes.byteLength,
    ).slice(),
    localBytes:
      50 +
      value.name.length +
      value.bytes.byteLength +
      portableZipDescriptorBytes,
  };
}

/** Validate the one-entry writer's bounded close tail against bytes already emitted. */
export function completePortableZipEntry(
  input: unknown,
  expected: Pick<PortableZipEntry, "name" | "bytes" | "offset">,
  writtenBytes: number,
) {
  const bound = requireEntry({ ...expected, crc32: 0, time: 0, date: 0 });
  const tail = storedZipView(
    input,
    171,
    portableZipCentralMaxBytes + portableZipEndBytes,
  );
  const centralBytes = tail.byteLength - portableZipEndBytes;
  const central = new Uint8Array(
    tail.buffer,
    tail.byteOffset,
    centralBytes,
  ).slice();
  const entry = inspectPortableZipCentral(central);
  const directory = inspectPortableZipEnd(
    new Uint8Array(
      tail.buffer,
      tail.byteOffset + centralBytes,
      portableZipEndBytes,
    ),
    bound.offset + writtenBytes + tail.byteLength,
  );
  if (
    entry.name !== bound.name ||
    entry.bytes !== bound.bytes ||
    entry.offset !== bound.offset ||
    writtenBytes !==
      50 + bound.name.length + bound.bytes + portableZipDescriptorBytes ||
    directory.entries !== 1 ||
    directory.bytes !== centralBytes
  )
    throw new DomainError("recovery_invalid");
  return { central, entry, localBytes: writtenBytes };
}

/** The exact local region includes the fixed ZIP64 header and signed descriptor. */
export function portableZipLocalBytes(value: unknown): number {
  const entry = requireEntry(value);
  return storedZipLocalBytes(entry);
}
