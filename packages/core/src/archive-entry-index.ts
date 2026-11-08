import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { archiveNameReservationSchema } from "./archive-staging.js";
import {
  capturePortableZipLocator,
  portableZipLocatorSchema,
} from "./portable-zip-read.js";

const entrySchema = archiveNameReservationSchema
  .extend({
    locator: portableZipLocatorSchema,
    consumed: z.boolean(),
  })
  .refine((value) => value.name === value.locator.name);

/** Capture technical file offsets only. No plaintext or financial metadata. */
export function captureArchiveEntryReservation(jobId: string, input: unknown) {
  const locator = capturePortableZipLocator(input);
  const entry = entrySchema.parse({
    jobId,
    name: locator.name,
    locator,
    consumed: false,
  });
  Object.freeze(entry.locator);
  return Object.freeze(entry);
}

/** Caller checks current job ownership in the same transaction as consuming this
 * entry. Reuse, corrupt index rows and cross-job substitution all fail closed. */
export function requireAvailableArchiveEntry(
  input: unknown,
  jobId: string,
  name: string,
) {
  const bound = archiveNameReservationSchema.parse({ jobId, name });
  const parsed = entrySchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.jobId !== bound.jobId ||
    parsed.data.name !== bound.name ||
    parsed.data.consumed
  )
    throw new DomainError("recovery_invalid");
  return capturePortableZipLocator(parsed.data.locator);
}

const scanSchema = z.strictObject({
  entries: countSchema.min(2),
  key: z.literal(true),
  manifest: z.literal(true),
});
/** A complete structural scan must contain both recovery roots before use. */
export function captureArchiveCatalogScan(input: unknown) {
  const parsed = scanSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("recovery_invalid");
  return Object.freeze(parsed.data);
}
export function requireArchiveCatalogConsumed(
  entries: number,
  consumed: number,
): void {
  countSchema.min(2).parse(entries);
  countSchema.parse(consumed);
  if (entries !== consumed) throw new DomainError("recovery_invalid");
}

/** Image object IDs have their own technical namespace, independent of ZIP part IDs. */
export function captureArchiveImageReservation(
  jobId: string,
  objectId: string,
) {
  return Object.freeze({
    jobId: uuidSchema.parse(jobId),
    name: `image:${uuidSchema.parse(objectId)}`,
  });
}
