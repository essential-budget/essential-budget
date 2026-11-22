import { z } from "zod";
import { countSchema, instantSchema, uuidSchema } from "./primitives.js";
import { imageMetadataSchema } from "./images.js";
import {
  recoveryRecipientSchema,
  recoveryIdentityMaxBytes,
} from "./recovery-keys.js";

// Bounds on one processing unit, not quotas on retained user data.
export const portablePartMaxBytes = 4 * 1024 * 1024;
export const portableCipherMaxBytes = portablePartMaxBytes + 4096;
export const portablePageMaxEntries = 256;
export const portableCurrentContentVersion = 3;
export const portableContentVersionSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(portableCurrentContentVersion),
]);

export const budgetPortableKinds = [
  "budget",
  "budget-guard",
  "account",
  "category",
  "flow",
  "schedule",
  "occurrence-change",
  "history",
  "schedule-position",
  "transaction",
  "source-identity",
  "bank-connection",
  "bank-account",
  "import-batch",
  "bank-transaction",
  "bank-sync-checkpoint",
  "product-record",
  "product-pairing",
  "product-name",
  "package-read",
  "receipt-batch",
  "receipt",
  "receipt-image",
  "receipt-line",
  "receipt-posting",
  "receipt-posting-line",
  "receipt-match-dismissal",
  "merchant-alias",
  "product-mapping",
  "receipt-sync-rule",
  "receipt-sync-proposal",
  "shopping-list",
  "shopping-item",
  "recipe",
  "recipe-ingredient",
  "recipe-image",
  "file-object",
  "attribution",
  "access-history",
] as const;
export const personalPortableKinds = [
  "user-settings",
  "user-budget-sort",
  "user-theme",
  "icon-set",
  "icon-set-item",
  "user-icon-override",
  "product-record",
  "product-pairing",
  "product-name",
  "notification-preferences",
  "notification-kind-preferences",
  "notification",
  "file-object",
] as const;
export const portableEntityKindSchema = z.enum([
  ...budgetPortableKinds,
  ...personalPortableKinds,
]);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const positiveCount = countSchema.positive();
const boundedBytes = positiveCount.max(portablePartMaxBytes);
const cipherBytes = positiveCount.max(portableCipherMaxBytes);
export const portablePageLinkSchema = z.strictObject({
  id: uuidSchema,
  ciphertextBytes: cipherBytes,
  ciphertextSha256: digestSchema,
});
export type PortablePageLink = z.infer<typeof portablePageLinkSchema>;
const keySchema = z.strictObject({
  keyId: uuidSchema,
  recipient: recoveryRecipientSchema,
  identitySha256: digestSchema,
});
const manifestFields = {
  format: z.literal("essential-budget-portable-v1"),
  contentVersion: portableContentVersionSchema,
  generationId: uuidSchema,
  createdAt: instantSchema,
  sourceId: uuidSchema,
  key: keySchema,
  firstPage: portablePageLinkSchema,
  pageCount: positiveCount,
  partCount: positiveCount,
  imageCount: countSchema,
};

/** Encrypted root; counts include every kind explicitly, including zero counts. */
export const portableManifestSchema = z
  .discriminatedUnion("scope", [
    z
      .strictObject({
        ...manifestFields,
        scope: z.literal("budget"),
        currencyLocked: z.boolean(),
        contents: z.record(z.enum(budgetPortableKinds), countSchema),
      })
      .refine(
        (value) =>
          value.contents.budget === 1 && value.contents["budget-guard"] === 1,
      ),
    z
      .strictObject({
        ...manifestFields,
        scope: z.literal("personal-assets"),
        contents: z.record(z.enum(personalPortableKinds), countSchema),
      })
      .refine((value) => value.contents["user-settings"] === 1),
  ])
  .refine((value) => {
    const rows = Object.values(value.contents);
    const totalRows = rows.reduce((total, count) => total + count, 0);
    const dataParts = value.partCount - value.imageCount;
    return (
      Math.ceil(value.partCount / portablePageMaxEntries) <= value.pageCount &&
      value.pageCount <= value.partCount &&
      value.imageCount === value.contents["file-object"] &&
      dataParts >= rows.filter((count) => count > 0).length &&
      Number.isSafeInteger(2 + value.pageCount + value.partCount) &&
      Number.isSafeInteger(totalRows)
    );
  });
export type PortableManifest = z.infer<typeof portableManifestSchema>;

const partFields = {
  id: uuidSchema,
  plaintextBytes: boundedBytes,
  plaintextSha256: digestSchema,
  ciphertextBytes: cipherBytes,
  ciphertextSha256: digestSchema,
};
export const portableDataPartSchema = z
  .strictObject({
    ...partFields,
    kind: z.literal("data"),
    entity: portableEntityKindSchema,
    rows: countSchema,
    offset: countSchema,
  })
  .refine((value) => Number.isSafeInteger(value.offset + value.plaintextBytes));
const imagePart = z
  .strictObject({
    ...partFields,
    kind: z.literal("image"),
    objectId: uuidSchema,
    metadata: imageMetadataSchema,
  })
  .refine(
    (value) =>
      value.plaintextBytes === value.metadata.byteSize &&
      value.plaintextSha256 === value.metadata.sha256,
  );
export const portablePartSchema = z
  .discriminatedUnion("kind", [portableDataPartSchema, imagePart])
  .refine((value) => value.ciphertextBytes > value.plaintextBytes);
export type PortablePart = z.infer<typeof portablePartSchema>;

/** Catalog pages themselves are independent age streams with opaque UUID names. */
export const portablePageSchema = z
  .strictObject({
    format: z.literal("essential-budget-portable-page-v1"),
    generationId: uuidSchema,
    id: uuidSchema,
    position: positiveCount,
    nextPage: portablePageLinkSchema.nullable(),
    parts: z.array(portablePartSchema).min(1).max(portablePageMaxEntries),
  })
  .refine((value) => {
    const ids = new Set<string>([value.id]);
    const images = new Set<string>();
    for (const part of value.parts) {
      if (ids.has(part.id)) return false;
      ids.add(part.id);
      if (part.kind === "image") {
        if (images.has(part.objectId)) return false;
        images.add(part.objectId);
      }
    }
    return value.nextPage === null || !ids.has(value.nextPage.id);
  });
export type PortablePage = z.infer<typeof portablePageSchema>;

/** Global page/part uniqueness and exact final totals must also hold in staging. */
export function matchesPortablePage(
  manifest: PortableManifest,
  page: PortablePage,
  expected: Pick<PortablePage, "id" | "position">,
): boolean {
  if (
    page.id !== expected.id ||
    page.position !== expected.position ||
    manifest.generationId !== page.generationId ||
    page.position > manifest.pageCount ||
    (page.position === 1 && page.id !== manifest.firstPage.id) ||
    (page.position === manifest.pageCount) !== (page.nextPage === null) ||
    page.parts.length > manifest.partCount
  )
    return false;
  let images = 0;
  const counts = new Map<string, number>();
  const ends = new Map<string, number>();
  for (const part of page.parts) {
    if (part.kind === "image") images++;
    else {
      const end = ends.get(part.entity);
      if (end !== undefined && part.offset !== end) return false;
      ends.set(part.entity, part.offset + part.plaintextBytes);
      const allowed = Object.entries(manifest.contents).find(
        ([kind]) => kind === part.entity,
      );
      const count = (counts.get(part.entity) ?? 0) + part.rows;
      if (
        !allowed ||
        allowed[1] === 0 ||
        !Number.isSafeInteger(count) ||
        count > allowed[1]
      )
        return false;
      counts.set(part.entity, count);
    }
  }
  return images <= manifest.imageCount;
}

export const portableEntryNameSchema = z
  .string()
  .max(40)
  .refine(
    (value) =>
      value === "key.age" ||
      value === "manifest.age" ||
      (value.endsWith(".age") &&
        uuidSchema.safeParse(value.slice(0, -4)).success),
  );
export function portableEntryName(id: string): string {
  return `${uuidSchema.parse(id)}.age`;
}

/** ZIP is only a stored container: no compression, ZIP encryption or links. */
export const portableArchiveEntrySchema = z
  .strictObject({
    name: portableEntryNameSchema,
    compressionMethod: z.literal(0),
    encrypted: z.literal(false),
    directory: z.literal(false),
    symlink: z.literal(false),
    compressedBytes: cipherBytes,
    uncompressedBytes: cipherBytes,
  })
  .refine(
    (value) =>
      value.compressedBytes === value.uncompressedBytes &&
      (value.name !== "key.age" ||
        value.uncompressedBytes <= recoveryIdentityMaxBytes),
  );
export type PortableArchiveEntry = z.infer<typeof portableArchiveEntrySchema>;

/** Match each local/central header to the same expected name and declared size. */
export function matchesPortableArchiveEntry(
  value: unknown,
  name: string,
  bytes: number,
): boolean {
  const entry = portableArchiveEntrySchema.safeParse(value);
  return (
    entry.success &&
    entry.data.name === name &&
    entry.data.uncompressedBytes === bytes
  );
}
