import { describe, expect, it } from "vitest";
import {
  hostedCatalogEntrySchema,
  hostedCatalogPageSchema,
  hostedCatalogManifestSchema,
  hostedDataEntry,
  encodeHostedCatalog,
} from "../src/backup-catalog.js";
import { budgetPortableKinds } from "../src/portable-manifest.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64);
const data = {
  kind: "data",
  id: id(4),
  entity: "budget",
  offset: 0,
  rows: 1,
  plaintextBytes: 100,
  plaintextSha256: hash,
  ciphertextBytes: 300,
  ciphertextSha256: hash,
};
const image = {
  kind: "image-reference",
  objectId: id(5),
  metadata: {
    mimeType: "image/png",
    byteSize: 100,
    sha256: hash,
    width: 5,
    height: 5,
  },
};
const link = { id: id(3), ciphertextBytes: 512, ciphertextSha256: hash };
const page = {
  format: "essential-budget-hosted-page-v1",
  generationId: id(1),
  id: id(3),
  position: 1,
  nextPage: null,
  entries: [data, image],
};
const counts = {
  ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
  budget: 1,
  "budget-guard": 1,
};
const manifest = {
  format: "essential-budget-hosted-v1",
  contentVersion: 1,
  scope: "budget",
  generationId: id(1),
  sourceId: id(2),
  sourceRevision: 0,
  capturedAt: "2026-11-01T00:00:00.000Z",
  currencyLocked: true,
  key: {
    keyId: id(9),
    recipient: "age1" + "q".repeat(58),
    identitySha256: hash,
  },
  firstPage: link,
  pageCount: 1,
  dataPartCount: 2,
  imageCount: 0,
  rowCount: 2,
  byteCount: 200,
  contents: counts,
};
describe("bounded hosted catalogs with pinned live images", () => {
  it("keeps captured root metadata exhaustive, scoped and independent of later key changes", () => {
    const value = hostedCatalogManifestSchema.parse(manifest);
    for (const contentVersion of [1, 2, 3])
      expect(
        hostedCatalogManifestSchema.parse({ ...manifest, contentVersion })
          .contentVersion,
      ).toBe(contentVersion);
    expect(value).toEqual(manifest);
    expect(
      hostedCatalogManifestSchema.parse({
        ...manifest,
        currencyLocked: false,
        sourceRevision: 1,
      }).currencyLocked,
    ).toBe(false);
    for (const patch of [
      { format: "essential-budget-portable-v1" },
      { contentVersion: 4 },
      { scope: "personal-assets" },
      { contents: { ...counts, account: undefined } },
      { contents: { ...counts, session: 1 } },
      { key: { ...manifest.key, passphrase: "synthetic" } },
      { grants: [] },
      { sourceRevision: -1 },
      { firstPage: { ...link, ciphertextSha256: "invalid" } },
      { firstPage: { ...link, ciphertextBytes: 200 } },
      { firstPage: { ...link, ciphertextBytes: 4195513 } },
    ])
      expect(
        hostedCatalogManifestSchema.safeParse({ ...manifest, ...patch })
          .success,
      ).toBe(false);
  });
  it("requires exact safe row, image, data-part and bounded-page totals without a total data quota", () => {
    const large = {
      ...manifest,
      contents: { ...counts, account: 1000000 },
      rowCount: 1000002,
      byteCount: 100000200,
      dataPartCount: 1000002,
      pageCount: 3907,
    };
    expect(hostedCatalogManifestSchema.safeParse(large).success).toBe(true);
    expect(
      hostedCatalogManifestSchema.safeParse({
        ...manifest,
        contents: { ...counts, "file-object": 1 },
        rowCount: 3,
        imageCount: 1,
        dataPartCount: 3,
      }).success,
    ).toBe(true);
    for (const patch of [
      { contents: { ...counts, budget: 0 } },
      { contents: { ...counts, "budget-guard": 0 } },
      { contents: { ...counts, account: Number.MAX_SAFE_INTEGER } },
      { rowCount: 3 },
      { byteCount: 1 },
      { imageCount: 1 },
      { dataPartCount: 1 },
      { dataPartCount: 201 },
      {
        dataPartCount: Number.MAX_SAFE_INTEGER,
        byteCount: Number.MAX_SAFE_INTEGER,
        imageCount: 1,
        contents: { ...counts, "file-object": 1 },
        rowCount: 3,
      },
      { pageCount: 3 },
      {
        pageCount: Number.MAX_SAFE_INTEGER,
        dataPartCount: Number.MAX_SAFE_INTEGER,
        byteCount: Number.MAX_SAFE_INTEGER,
      },
    ])
      expect(
        hostedCatalogManifestSchema.safeParse({ ...manifest, ...patch })
          .success,
      ).toBe(false);
    expect(
      hostedCatalogManifestSchema.safeParse({ ...large, pageCount: 3906 })
        .success,
    ).toBe(false);
  });
  it("retains live image metadata without inventing portable ciphertext and rejects personal data entries", () => {
    expect(hostedCatalogEntrySchema.parse(image)).toEqual(image);
    for (const entry of [
      {
        ...image,
        kind: "image",
        id: id(6),
        ciphertextBytes: 300,
        ciphertextSha256: hash,
      },
      { ...image, metadata: { ...image.metadata, width: 0 } },
      { ...data, entity: "user-settings" },
      { ...data, ciphertextBytes: 301 },
      { ...data, rows: 2049 },
      { ...data, rows: 101 },
      { ...data, offset: Number.MAX_SAFE_INTEGER },
    ])
      expect(hostedCatalogEntrySchema.safeParse(entry).success).toBe(false);
    expect(
      hostedCatalogEntrySchema.safeParse({ ...data, rows: 0 }).success,
    ).toBe(true);
  });
  it("rejects duplicate data or image identities and direct catalog cycles within a page", () => {
    expect(hostedCatalogPageSchema.parse(page)).toEqual(page);
    for (const entries of [
      [data, data],
      [image, image],
      [{ ...data, id: page.id }],
      [],
      Array.from({ length: 257 }, (_, i) => ({ ...data, id: id(100 + i) })),
    ])
      expect(
        hostedCatalogPageSchema.safeParse({ ...page, entries }).success,
      ).toBe(false);
    for (const nextPage of [
      link,
      { ...link, id: data.id },
      { ...link, id: id(8), ciphertextBytes: 200 },
      { ...link, id: id(8), ciphertextBytes: 4195513 },
    ])
      expect(
        hostedCatalogPageSchema.safeParse({ ...page, nextPage }).success,
      ).toBe(false);
    expect(
      hostedCatalogPageSchema.safeParse({
        ...page,
        nextPage: { ...link, id: id(8) },
      }).success,
    ).toBe(true);
    // Live image IDs occupy another bucket; they are not encrypted catalog object names.
    expect(
      hostedCatalogPageSchema.safeParse({
        ...page,
        entries: [{ ...image, objectId: page.id }],
      }).success,
    ).toBe(true);
  });
  it("projects only verified portable fields from strict upload metadata", () => {
    const descriptor = {
      ...data,
      generationId: id(1),
      start: { row: 1, byte: 0 },
      next: { row: 2, byte: 0 },
    };
    const raw = { ...descriptor };
    Reflect.deleteProperty(raw, "kind");
    expect(hostedDataEntry(raw)).toEqual(data);
    expect(() => hostedDataEntry({ ...raw, rows: 101 })).toThrow();
    expect(() => hostedDataEntry({ ...raw, ciphertextBytes: 301 })).toThrow(
      "invalid_input",
    );
    expect(() => hostedDataEntry({ ...raw, credential: "synthetic" })).toThrow(
      "invalid_input",
    );
  });
  it("encodes normalized metadata deterministically and bounds a maximum page well below one encryption unit", () => {
    for (const value of [page, manifest]) {
      const encoded = encodeHostedCatalog(value);
      expect(JSON.parse(new TextDecoder().decode(encoded))).toEqual(value);
      const reversed = Object.fromEntries(Object.entries(value).reverse());
      expect(encodeHostedCatalog(reversed)).toEqual(encoded);
    }
    const maximum = {
      ...page,
      entries: Array.from({ length: 256 }, (_, i) => ({
        ...data,
        id: id(100 + i),
        offset: Number.MAX_SAFE_INTEGER - 4194304,
        rows: 2048,
        plaintextBytes: 4194304,
        ciphertextBytes: 4195512,
      })),
    };
    const encoded = encodeHostedCatalog(maximum);
    expect(JSON.parse(new TextDecoder().decode(encoded)).entries).toHaveLength(
      256,
    );
    expect(encoded.byteLength).toBeLessThan(256 * 1024);
    expect(() =>
      encodeHostedCatalog({
        ...page,
        entries: [{ ...data, passphrase: "synthetic" }],
      }),
    ).toThrow("invalid_input");
    expect(() => encodeHostedCatalog(null)).toThrow("invalid_input");
  });
});
