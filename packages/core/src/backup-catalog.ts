import { z } from "zod";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import { imageMetadataSchema } from "./images.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";
import {
  budgetPortableKinds,
  portableContentVersionSchema,
  portableDataPartSchema,
  portablePageLinkSchema,
  portablePageMaxEntries,
} from "./portable-manifest.js";
import { portableCiphertextSize } from "./portable-cipher.js";
import { snapshotUploadDescriptorSchema } from "./backup-upload.js";

const hostedDataPartSchema = portableDataPartSchema
  .safeExtend({
    entity: z.enum(budgetPortableKinds),
    rows: countSchema.max(2048),
  })
  .refine(
    (value) =>
      value.rows <= value.plaintextBytes &&
      value.ciphertextBytes === portableCiphertextSize(value.plaintextBytes),
  );

/** Hosted images remain pinned live objects; portable exports encrypt their bytes separately. */
export const hostedCatalogEntrySchema = z.discriminatedUnion("kind", [
  hostedDataPartSchema,
  z.strictObject({
    kind: z.literal("image-reference"),
    objectId: uuidSchema,
    metadata: imageMetadataSchema,
  }),
]);
const hostedPageLinkSchema = portablePageLinkSchema.extend({
  ciphertextBytes: countSchema.min(201).max(4195512),
});
export const hostedCatalogPageSchema = z
  .strictObject({
    format: z.literal("essential-budget-hosted-page-v1"),
    generationId: uuidSchema,
    id: uuidSchema,
    position: countSchema.positive(),
    nextPage: hostedPageLinkSchema.nullable(),
    entries: z
      .array(hostedCatalogEntrySchema)
      .min(1)
      .max(portablePageMaxEntries),
  })
  .refine((value) => {
    const objects = new Set<string>([value.id]);
    const images = new Set<string>();
    for (const entry of value.entries) {
      const ids = entry.kind === "data" ? objects : images;
      const id = entry.kind === "data" ? entry.id : entry.objectId;
      if (ids.has(id)) return false;
      ids.add(id);
    }
    return value.nextPage === null || !objects.has(value.nextPage.id);
  });
export type HostedCatalogPage = z.infer<typeof hostedCatalogPageSchema>;
export const hostedCatalogManifestSchema = z
  .strictObject({
    format: z.literal("essential-budget-hosted-v1"),
    contentVersion: portableContentVersionSchema,
    scope: z.literal("budget"),
    generationId: uuidSchema,
    sourceId: uuidSchema,
    sourceRevision: countSchema,
    capturedAt: instantSchema,
    currencyLocked: z.boolean(),
    key: recoveryKeyMaterialSchema.pick({
      keyId: true,
      recipient: true,
      identitySha256: true,
    }),
    firstPage: hostedPageLinkSchema,
    pageCount: countSchema.positive(),
    dataPartCount: countSchema.positive(),
    imageCount: countSchema,
    rowCount: countSchema.positive(),
    byteCount: countSchema.positive(),
    contents: z.record(z.enum(budgetPortableKinds), countSchema),
  })
  .refine((value) => {
    const counts = Object.values(value.contents);
    const rows = counts.reduce((total, count) => total + count, 0);
    const entries = value.dataPartCount + value.imageCount;
    return (
      value.contents.budget === 1 &&
      value.contents["budget-guard"] === 1 &&
      Number.isSafeInteger(rows) &&
      rows === value.rowCount &&
      value.byteCount >= rows &&
      value.imageCount === value.contents["file-object"] &&
      value.dataPartCount >= counts.filter((count) => count > 0).length &&
      value.dataPartCount <= value.byteCount &&
      Number.isSafeInteger(entries) &&
      Math.ceil(entries / portablePageMaxEntries) <= value.pageCount &&
      value.pageCount <= entries &&
      Number.isSafeInteger(value.pageCount + 1)
    );
  });
export type HostedCatalogManifest = z.infer<typeof hostedCatalogManifestSchema>;

/** Remove upload-only cursors while preserving the exact independently verified data descriptor. */
export function hostedDataEntry(input: unknown) {
  const checked = snapshotUploadDescriptorSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const {
    id,
    entity,
    offset,
    rows,
    plaintextBytes,
    plaintextSha256,
    ciphertextBytes,
    ciphertextSha256,
  } = checked.data;
  return hostedDataPartSchema.parse({
    kind: "data",
    id,
    entity,
    offset,
    rows,
    plaintextBytes,
    plaintextSha256,
    ciphertextBytes,
    ciphertextSha256,
  });
}

/** Only normalized strict metadata enters an encrypted catalog, under the same bounded part contract. */
export function encodeHostedCatalog(input: unknown): Uint8Array<ArrayBuffer> {
  const parsed = z
    .union([hostedCatalogPageSchema, hostedCatalogManifestSchema])
    .safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const bytes = new TextEncoder().encode(JSON.stringify(parsed.data));
  return bytes;
}
