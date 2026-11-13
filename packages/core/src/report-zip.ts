import { DomainError } from "./primitives.js";
import { z } from "zod";
import {
  reportArchiveEntrySchema,
  reportArchiveNames,
} from "./report-archive.js";
import {
  inspectStoredZipEnd,
  inspectStoredZipCentral,
  inspectStoredZipLocal,
  requireStoredZipEntry,
  storedZipLocalBytes,
  type StoredZipDirectory,
} from "./stored-zip.js";

function requireEntry(input: unknown) {
  const entry = requireStoredZipEntry(input);
  reportArchiveEntrySchema.parse({
    name: entry.name,
    compressionMethod: 0,
    encrypted: false,
    directory: false,
    symlink: false,
    compressedBytes: entry.bytes,
    uncompressedBytes: entry.bytes,
  });
  if (entry.time !== 0 || entry.date !== 33)
    throw new DomainError("recovery_invalid");
  return entry;
}

/** Three fixed names in fixed order keep every local offset below the ZIP32 boundary. */
export function inspectReportZipEnd(input: unknown, archiveBytes: number) {
  const directory = inspectStoredZipEnd(input, archiveBytes);
  if (directory.entries !== 3 || directory.bytes !== 229)
    throw new DomainError("recovery_invalid");
  return directory;
}
export function inspectReportZipCentral(input: unknown) {
  return requireEntry(inspectStoredZipCentral(input));
}
export function inspectReportZipLocal(
  header: unknown,
  descriptor: unknown,
  entry: unknown,
): void {
  inspectStoredZipLocal(header, descriptor, requireEntry(entry));
}
/** All payloads are contiguous; comments, trailing files, duplicates and gaps are refused. */
export function requireReportZipLayout(
  input: unknown,
  directory: StoredZipDirectory,
) {
  const values = z.array(z.unknown()).length(3).parse(input);
  let offset = 0;
  const entries = values.map((value, index) => {
    const entry = requireEntry(value);
    if (entry.name !== reportArchiveNames[index] || entry.offset !== offset)
      throw new DomainError("recovery_invalid");
    offset += storedZipLocalBytes(entry);
    return Object.freeze(entry);
  });
  if (
    directory.entries !== 3 ||
    directory.bytes !== 229 ||
    offset !== directory.offset
  )
    throw new DomainError("recovery_invalid");
  return Object.freeze(entries);
}
