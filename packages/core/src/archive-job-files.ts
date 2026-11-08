import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { captureArchiveJob } from "./archive-staging.js";

export const archiveStagingDirectory = "essential-budget-archive-staging-v1";
export const archiveOwnerFile = "owner.ebas";
export const archiveOwnerMaxBytes = 512;
export const archiveDataFileSchema = z.enum([
  "archive.zip",
  "directory.bin",
  "receipts.bin",
  "parts.bin",
]);
export type ArchiveDataFile = z.infer<typeof archiveDataFileSchema>;
export const archiveJobEntrySchema = z.strictObject({
  name: z.enum([archiveOwnerFile, ...archiveDataFileSchema.options]),
  kind: z.literal("file"),
});
const magic = "EBAS1\n";

export function archiveJobDirectory(id: string): string {
  return "job-" + uuidSchema.parse(id);
}
export function archiveJobDirectoryId(input: unknown): string | null {
  if (typeof input !== "string" || !input.startsWith("job-")) return null;
  const parsed = uuidSchema.safeParse(input.slice(4));
  return parsed.success ? parsed.data : null;
}
export function archiveJobLockName(id: string): string {
  return "essential-budget:archive-job:v1:" + uuidSchema.parse(id);
}

/** Immutable technical ownership marker, never credentials or financial contents. */
export function encodeArchiveJobOwner(input: unknown): Uint8Array<ArrayBuffer> {
  const job = captureArchiveJob(input);
  if (job.state !== "active") throw new DomainError("invalid_input");
  return new TextEncoder().encode(magic + JSON.stringify(job));
}

/** Require the exact canonical bytes and bind the marker to its containing path. */
export function decodeArchiveJobOwner(input: unknown, directory: string) {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.length > archiveOwnerMaxBytes
  )
    throw new DomainError("recovery_invalid");
  const bytes = new Uint8Array(input),
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text.startsWith(magic)) throw new DomainError("recovery_invalid");
  const job = captureArchiveJob(
      JSON.parse(text.slice(magic.length)) as unknown,
    ),
    canonical = encodeArchiveJobOwner(job);
  if (job.id !== archiveJobDirectoryId(directory))
    throw new DomainError("cancelled");
  if (
    bytes.length !== canonical.length ||
    bytes.some((byte, index) => byte !== canonical[index])
  )
    throw new DomainError("recovery_invalid");
  return job;
}
