import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import {
  personalExportContextSchema,
  personalExportPartSchema,
} from "./personal-export.js";
import {
  personalPortableKinds,
  portableManifestSchema,
  portablePageLinkSchema,
  portablePageMaxEntries,
} from "./portable-manifest.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";

const entity = z.enum(personalPortableKinds);
const progressSchema = z.strictObject({
  exportId: uuidSchema,
  parts: countSchema,
  images: countSchema,
  rows: countSchema,
  bytes: countSchema,
  contents: z.partialRecord(entity, countSchema),
  offsets: z.partialRecord(entity, countSchema),
  lastImage: uuidSchema.nullable(),
});
export type PersonalArchiveProgress = z.infer<typeof progressSchema>;

/** Fixed-size accounting for a captured personal source, independent of archive size. */
export function startPersonalArchive(input: unknown): PersonalArchiveProgress {
  const capture = personalExportContextSchema.parse(input);
  return {
    exportId: capture.exportId,
    parts: 0,
    images: 0,
    rows: 0,
    bytes: 0,
    contents: {},
    offsets: {},
    lastImage: null,
  };
}
/** The fragment must also pass checksum, cursor and UTF-8 framing validation before use.
 * Commit this fresh summary only after its encrypted part has been acknowledged. */
export function advancePersonalArchiveData(
  input: unknown,
  state: unknown,
  fragment: unknown,
): PersonalArchiveProgress {
  const capture = personalExportContextSchema.parse(input),
    progress = progressSchema.parse(state),
    part = personalExportPartSchema.parse(fragment);
  if (
    progress.exportId !== capture.exportId ||
    part.exportId !== capture.exportId ||
    capture.contents[part.entity] === 0 ||
    part.offset !== (progress.offsets[part.entity] ?? 0)
  )
    throw new DomainError("invalid_input");
  const next = progressSchema.parse({
    ...progress,
    parts: progress.parts + 1,
    rows: progress.rows + part.rows,
    bytes: progress.bytes + part.byteCount,
    contents: {
      ...progress.contents,
      [part.entity]: (progress.contents[part.entity] ?? 0) + part.rows,
    },
    offsets: {
      ...progress.offsets,
      [part.entity]: part.offset + part.byteCount,
    },
  });
  if (
    next.rows > capture.rowCount ||
    next.bytes > capture.byteCount ||
    next.contents[part.entity]! > capture.contents[part.entity]
  )
    throw new DomainError("invalid_input");
  return next;
}
/** Captured file-object records are emitted in ascending UUID order. Their exact
 * metadata is checked separately; images cannot precede their completed source rows. */
export function advancePersonalArchiveImage(
  input: unknown,
  state: unknown,
  objectId: unknown,
): PersonalArchiveProgress {
  const capture = personalExportContextSchema.parse(input),
    progress = progressSchema.parse(state),
    id = uuidSchema.parse(objectId);
  if (
    progress.exportId !== capture.exportId ||
    (progress.lastImage !== null && id <= progress.lastImage) ||
    progress.images >= capture.imageCount ||
    progress.images >= (progress.contents["file-object"] ?? 0)
  )
    throw new DomainError("invalid_input");
  return progressSchema.parse({
    ...progress,
    parts: progress.parts + 1,
    images: progress.images + 1,
    lastImage: id,
  });
}
/** Exact totals precede root creation; the writer must additionally finish UTF-8
 * row framing, encrypted descriptor exhaustion and independent archive validation. */
export function createPersonalArchiveManifest(
  input: unknown,
  state: unknown,
  material: unknown,
  first: unknown,
) {
  const capture = personalExportContextSchema.parse(input),
    progress = progressSchema.parse(state),
    key = recoveryKeyMaterialSchema.parse(material),
    firstPage = portablePageLinkSchema.parse(first);
  if (
    progress.exportId !== capture.exportId ||
    progress.rows !== capture.rowCount ||
    progress.bytes !== capture.byteCount ||
    progress.images !== capture.imageCount ||
    !personalPortableKinds.every(
      (kind) => (progress.contents[kind] ?? 0) === capture.contents[kind],
    )
  )
    throw new DomainError("invalid_input");
  return portableManifestSchema.parse({
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    scope: "personal-assets",
    generationId: capture.exportId,
    sourceId: capture.sourceId,
    createdAt: capture.capturedAt,
    key: {
      keyId: key.keyId,
      recipient: key.recipient,
      identitySha256: key.identitySha256,
    },
    firstPage,
    pageCount: Math.ceil(progress.parts / portablePageMaxEntries),
    partCount: progress.parts,
    imageCount: progress.images,
    contents: capture.contents,
  });
}
