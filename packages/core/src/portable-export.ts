import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import {
  hostedCatalogManifestSchema,
  type HostedCatalogManifest,
} from "./backup-catalog.js";
import { backupExportEntrySchema } from "./backup-export-metadata.js";
import {
  budgetPortableKinds,
  portableManifestSchema,
  portablePageMaxEntries,
  portablePageLinkSchema,
} from "./portable-manifest.js";

const entity = z.enum(budgetPortableKinds);
const progressSchema = z.strictObject({
  generationId: uuidSchema,
  nextDataPosition: countSchema,
  lastImage: uuidSchema.nullable(),
  parts: countSchema,
  images: countSchema,
  rows: countSchema,
  bytes: countSchema,
  contents: z.partialRecord(entity, countSchema),
  offsets: z.partialRecord(entity, countSchema),
});
export type PortableExportProgress = z.infer<typeof progressSchema>;

/** A fixed-size reverse summary; opaque IDs remain in persistent archive staging. */
export function startPortableExport(input: unknown): PortableExportProgress {
  const manifest = hostedCatalogManifestSchema.parse(input);
  return {
    generationId: manifest.generationId,
    nextDataPosition: manifest.dataPartCount,
    lastImage: null,
    parts: 0,
    images: 0,
    rows: 0,
    bytes: 0,
    contents: {},
    offsets: {},
  };
}

/** Consume only metadata already bound to a live held generation. Return a fresh
 * summary before effects; the caller commits it only after writing the exact part. */
export function advancePortableExport(
  input: unknown,
  state: unknown,
  value: unknown,
): PortableExportProgress {
  const manifest = hostedCatalogManifestSchema.parse(input),
    progress = progressSchema.parse(state),
    entry = backupExportEntrySchema.parse(value);
  if (progress.generationId !== manifest.generationId)
    throw new DomainError("invalid_input");
  const next = {
    ...progress,
    parts: progress.parts + 1,
    contents: { ...progress.contents },
    offsets: { ...progress.offsets },
  };
  if (entry.kind === "image-reference") {
    if (
      progress.nextDataPosition !== manifest.dataPartCount ||
      (progress.lastImage !== null && entry.objectId >= progress.lastImage)
    )
      throw new DomainError("invalid_input");
    next.images++;
    next.lastImage = entry.objectId;
  } else {
    if (
      manifest.contents[entry.entity] === 0 ||
      entry.position !== progress.nextDataPosition ||
      progress.images !== manifest.imageCount ||
      (progress.offsets[entry.entity] !== undefined &&
        entry.offset + entry.plaintextBytes !== progress.offsets[entry.entity])
    )
      throw new DomainError("invalid_input");
    next.nextDataPosition--;
    next.rows += entry.rows;
    next.bytes += entry.plaintextBytes;
    next.contents[entry.entity] =
      (next.contents[entry.entity] ?? 0) + entry.rows;
    next.offsets[entry.entity] = entry.offset;
  }
  if (
    next.parts > manifest.dataPartCount + manifest.imageCount ||
    next.images > manifest.imageCount ||
    next.rows > manifest.rowCount ||
    next.bytes > manifest.byteCount ||
    !Object.entries(next.contents).every(
      ([kind, rows]) => rows <= manifest.contents[entity.parse(kind)],
    )
  )
    throw new DomainError("invalid_input");
  return progressSchema.parse(next);
}

/** Exact reverse totals and offset-zero completion precede portable root creation. */
export function completePortableExport(
  input: unknown,
  state: unknown,
): HostedCatalogManifest {
  const manifest = hostedCatalogManifestSchema.parse(input),
    progress = progressSchema.parse(state);
  if (
    progress.generationId !== manifest.generationId ||
    progress.nextDataPosition !== 0 ||
    progress.parts !== manifest.dataPartCount + manifest.imageCount ||
    progress.images !== manifest.imageCount ||
    progress.rows !== manifest.rowCount ||
    progress.bytes !== manifest.byteCount ||
    !budgetPortableKinds.every(
      (kind) =>
        (progress.contents[kind] ?? 0) === manifest.contents[kind] &&
        (manifest.contents[kind] === 0
          ? progress.offsets[kind] === undefined
          : progress.offsets[kind] === 0),
    )
  )
    throw new DomainError("invalid_input");
  return manifest;
}

/** Bind the portable root to the completed captured source and the actual first
 * encrypted page. Generated pages use a full bounded reverse buffer. */
export function createPortableExportManifest(
  input: unknown,
  state: unknown,
  first: unknown,
) {
  const manifest = completePortableExport(input, state),
    firstPage = portablePageLinkSchema.parse(first);
  const partCount = manifest.dataPartCount + manifest.imageCount;
  return portableManifestSchema.parse({
    format: "essential-budget-portable-v1",
    contentVersion: manifest.contentVersion,
    scope: "budget",
    generationId: manifest.generationId,
    createdAt: manifest.capturedAt,
    sourceId: manifest.sourceId,
    currencyLocked: manifest.currencyLocked,
    key: manifest.key,
    firstPage,
    pageCount: Math.ceil(partCount / portablePageMaxEntries),
    partCount,
    imageCount: manifest.imageCount,
    contents: manifest.contents,
  });
}
