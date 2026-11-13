import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  budgetPortableKinds,
  personalPortableKinds,
  portableManifestSchema,
  portablePageSchema,
  portablePartSchema,
  portableEntryNameSchema,
  portableEntryName,
  portableArchiveEntrySchema,
  matchesPortableArchiveEntry,
  matchesPortablePage,
  portablePartMaxBytes,
  portableCipherMaxBytes,
} from "../src/portable-manifest.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64);
const link = (n: number) => ({
  id: id(n),
  ciphertextBytes: 512,
  ciphertextSha256: hash,
});
const budgetCounts = {
  ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
  budget: 1,
  "budget-guard": 1,
};
const rawManifest = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  createdAt: "2026-10-31T00:00:00.000Z",
  sourceId: id(2),
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: hash,
  },
  scope: "budget",
  currencyLocked: true,
  contents: budgetCounts,
  firstPage: link(4),
  pageCount: 1,
  partCount: 2,
  imageCount: 0,
};
const manifest = portableManifestSchema.parse(rawManifest);
const data = {
  kind: "data",
  id: id(5),
  plaintextBytes: 128,
  plaintextSha256: hash,
  ciphertextBytes: 512,
  ciphertextSha256: "b".repeat(64),
  entity: "budget",
  rows: 1,
  offset: 0,
};
const image = {
  kind: "image",
  id: id(7),
  plaintextBytes: 100,
  plaintextSha256: hash,
  ciphertextBytes: 400,
  ciphertextSha256: "b".repeat(64),
  objectId: id(8),
  metadata: {
    mimeType: "image/png",
    byteSize: 100,
    sha256: hash,
    width: 1,
    height: 1,
  },
};
const rawPage = {
  format: "essential-budget-portable-page-v1",
  generationId: id(1),
  id: id(4),
  position: 1,
  nextPage: null,
  parts: [data, { ...data, id: id(6), entity: "budget-guard" }],
};
const page = portablePageSchema.parse(rawPage);
const entry = {
  name: "key.age",
  compressionMethod: 0,
  encrypted: false,
  directory: false,
  symlink: false,
  compressedBytes: 256,
  uncompressedBytes: 256,
};

describe("portable encrypted recovery-set contract", () => {
  it("retains supported content versions and refuses unknown versions", () => {
    for (const contentVersion of [1, 2, 3])
      expect(
        portableManifestSchema.parse({ ...rawManifest, contentVersion })
          .contentVersion,
      ).toBe(contentVersion);
    for (const contentVersion of [0, 4, null, "2", 1.5])
      expect(
        portableManifestSchema.safeParse({ ...rawManifest, contentVersion })
          .success,
      ).toBe(false);
  });
  it("requires exhaustive budget coverage and preserves an irreversible currency lock independently of financial rows", () => {
    expect(manifest.scope).toBe("budget");
    expect(manifest).toMatchObject({
      currencyLocked: true,
      contents: { account: 0, transaction: 0, history: 0 },
    });
    expect(
      portableManifestSchema.parse({ ...rawManifest, currencyLocked: false }),
    ).toMatchObject({ currencyLocked: false });
    for (const patch of [
      { format: "legacy-backup" },
      { contentVersion: 4 },
      { currencyLocked: undefined },
      { contents: { ...budgetCounts, budget: 0 } },
      { contents: { ...budgetCounts, "budget-guard": 0 } },
      { contents: { ...budgetCounts, account: undefined } },
      { contents: { ...budgetCounts, session: 0 } },
      { key: { ...rawManifest.key, passphrase: "secret" } },
      { grants: [] },
      { firstPage: { id: id(4) } },
      { firstPage: { ...link(4), ciphertextSha256: "invalid" } },
      {
        firstPage: { ...link(4), ciphertextBytes: portableCipherMaxBytes + 1 },
      },
    ])
      expect(
        portableManifestSchema.safeParse({ ...rawManifest, ...patch }).success,
      ).toBe(false);
  });
  it("distinguishes explicit personal assets from a budget and rejects implicit access restoration", () => {
    const personal = {
      ...rawManifest,
      scope: "personal-assets",
      currencyLocked: undefined,
      contents: {
        ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
        "user-settings": 1,
      },
      partCount: 1,
    };
    const valid = { ...personal };
    Reflect.deleteProperty(valid, "currencyLocked");
    expect(portableManifestSchema.parse(valid)).toMatchObject({
      scope: "personal-assets",
    });
    for (const patch of [
      { contents: { ...valid.contents, "user-settings": 0 } },
      { contents: { ...valid.contents, "budget-access": 2 } },
      { destinationUserId: id(9) },
    ])
      expect(
        portableManifestSchema.safeParse({ ...valid, ...patch }).success,
      ).toBe(false);
  });
  it("bounds processing units while supporting arbitrarily many bounded pages within safe integer limits", () => {
    const many = {
      ...rawManifest,
      contents: { ...budgetCounts, transaction: 1000000 },
      partCount: 1000002,
      pageCount: 3907,
    };
    expect(portableManifestSchema.safeParse(many).success).toBe(true);
    for (const patch of [
      { pageCount: 3906 },
      { pageCount: 1000003 },
      { imageCount: 1 },
      { partCount: 1 },
      { contents: { ...budgetCounts, transaction: Number.MAX_SAFE_INTEGER } },
      {
        pageCount: Number.MAX_SAFE_INTEGER,
        partCount: Number.MAX_SAFE_INTEGER,
        contents: { ...budgetCounts, transaction: Number.MAX_SAFE_INTEGER - 2 },
      },
    ])
      expect(
        portableManifestSchema.safeParse({ ...many, ...patch }).success,
      ).toBe(false);
    expect(portablePartSchema.safeParse({ ...data, rows: 0 }).success).toBe(
      true,
    );
    expect(
      portablePartSchema.safeParse({
        ...data,
        plaintextBytes: portablePartMaxBytes,
        ciphertextBytes: portableCipherMaxBytes,
      }).success,
    ).toBe(true);
    for (const patch of [
      { plaintextBytes: portablePartMaxBytes + 1 },
      { ciphertextBytes: portableCipherMaxBytes + 1 },
      { ciphertextBytes: 128 },
      { rows: -1 },
      { rows: 1.5 },
      { plaintextSha256: "invalid" },
      { offset: Number.MAX_SAFE_INTEGER },
    ])
      expect(portablePartSchema.safeParse({ ...data, ...patch }).success).toBe(
        false,
      );
  });
  it("correlates image bytes and checksums with validated immutable image metadata", () => {
    expect(portablePartSchema.parse(image)).toMatchObject({ objectId: id(8) });
    for (const patch of [
      { plaintextBytes: 101 },
      { plaintextSha256: "b".repeat(64) },
      { metadata: { ...image.metadata, width: 0 } },
      { metadata: { ...image.metadata, byteSize: 2097153 } },
    ])
      expect(portablePartSchema.safeParse({ ...image, ...patch }).success).toBe(
        false,
      );
  });
  it("rejects duplicate entries, image identities and cycles within a page before staging", () => {
    for (const parts of [
      [data, data],
      [{ ...data, id: id(4) }],
      [image, { ...image, id: id(9) }],
      [],
      Array.from({ length: 257 }, (_, i) => ({ ...data, id: id(100 + i) })),
    ])
      expect(portablePageSchema.safeParse({ ...rawPage, parts }).success).toBe(
        false,
      );
    for (const nextPage of [link(4), link(5)])
      expect(
        portablePageSchema.safeParse({ ...rawPage, nextPage }).success,
      ).toBe(false);
    expect(
      portablePageSchema.safeParse({ ...rawPage, nextPage: link(20) }).success,
    ).toBe(true);
  });
  it("requires the exact generation and caller's expected chain position", () => {
    expect(
      matchesPortablePage(manifest, page, { id: id(4), position: 1 }),
    ).toBe(true);
    expect(
      matchesPortablePage(manifest, page, { id: id(9), position: 1 }),
    ).toBe(false);
    expect(
      matchesPortablePage(manifest, page, { id: id(4), position: 2 }),
    ).toBe(false);
    for (const patch of [
      { generationId: id(9) },
      { position: 2 },
      { id: id(20) },
      { nextPage: link(20) },
    ]) {
      const other = portablePageSchema.parse({ ...rawPage, ...patch });
      expect(matchesPortablePage(manifest, other, other)).toBe(false);
    }
    const multi = portableManifestSchema.parse({
      ...rawManifest,
      pageCount: 2,
    });
    const first = portablePageSchema.parse({
      ...rawPage,
      nextPage: link(20),
      parts: [data],
    });
    const second = portablePageSchema.parse({
      ...rawPage,
      id: id(20),
      position: 2,
      parts: [rawPage.parts[1]],
    });
    expect(matchesPortablePage(multi, first, first)).toBe(true);
    expect(
      matchesPortablePage(multi, second, {
        id: first.nextPage!.id,
        position: 2,
      }),
    ).toBe(true);
    expect(matchesPortablePage(multi, page, page)).toBe(false);
  });
  it("rejects wrong-scope kinds, excess rows, images and per-page counts", () => {
    for (const parts of [
      [{ ...data, entity: "user-settings" }],
      [{ ...data, entity: "account", rows: 0 }],
      [{ ...data, rows: 2 }],
      [data, { ...data, id: id(10), offset: 128 }],
      [image],
      [
        data,
        { ...data, id: id(10), entity: "budget-guard" },
        { ...data, id: id(11) },
      ],
    ]) {
      const bad = portablePageSchema.parse({ ...rawPage, parts });
      expect(matchesPortablePage(manifest, bad, bad)).toBe(false);
    }
    const gap = portablePageSchema.parse({
      ...rawPage,
      parts: [data, { ...data, id: id(10), offset: 129 }],
    });
    expect(matchesPortablePage(manifest, gap, gap)).toBe(false);
    const withImage = portableManifestSchema.parse({
      ...rawManifest,
      contents: { ...budgetCounts, "file-object": 1 },
      imageCount: 1,
      partCount: 4,
    });
    const imagePage = portablePageSchema.parse({ ...rawPage, parts: [image] });
    expect(matchesPortablePage(withImage, imagePage, imagePage)).toBe(true);
    const large = portableManifestSchema.parse({
      ...rawManifest,
      contents: { ...budgetCounts, transaction: Number.MAX_SAFE_INTEGER - 2 },
      partCount: 3,
    });
    const overflow = portablePageSchema.parse({
      ...rawPage,
      parts: [
        { ...data, entity: "transaction", rows: Number.MAX_SAFE_INTEGER - 2 },
        { ...data, id: id(10), entity: "transaction", rows: 10, offset: 128 },
      ],
    });
    expect(matchesPortablePage(large, overflow, overflow)).toBe(false);
  });
  it("admits only canonical root names and opaque UUID file names", () => {
    expect(portableEntryName(id(42))).toBe(id(42) + ".age");
    expect(() => portableEntryName("../key")).toThrow();
    for (const name of ["key.age", "manifest.age", id(42) + ".age"])
      expect(portableEntryNameSchema.safeParse(name).success).toBe(true);
    for (const name of [
      "../key.age",
      "/key.age",
      "x\\key.age",
      "key.age/",
      "KEY.age",
      "key.age\0",
      "manifest.json",
      "x.age",
      id(42).toUpperCase().replace("4000", "F000") + ".age",
      "file:///key.age",
    ])
      expect(portableEntryNameSchema.safeParse(name).success).toBe(false);
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 100 }), (value) => {
        expect(
          portableEntryNameSchema.safeParse("../" + value + ".age").success,
        ).toBe(false);
      }),
      { seed: 10502, numRuns: 100 },
    );
  });
  it("rejects compressed, encrypted, linked, oversized or mismatched archive entries", () => {
    expect(matchesPortableArchiveEntry(entry, "key.age", 256)).toBe(true);
    expect(matchesPortableArchiveEntry(entry, "manifest.age", 256)).toBe(false);
    expect(matchesPortableArchiveEntry(entry, "key.age", 257)).toBe(false);
    for (const patch of [
      { compressionMethod: 8 },
      { encrypted: true },
      { directory: true },
      { symlink: true },
      { uncompressedBytes: 257 },
      { name: "../key.age" },
      { compressedBytes: 4097, uncompressedBytes: 4097 },
    ])
      expect(
        matchesPortableArchiveEntry({ ...entry, ...patch }, "key.age", 256),
      ).toBe(false);
    expect(
      portableArchiveEntrySchema.safeParse({
        ...entry,
        name: "manifest.age",
        compressedBytes: portableCipherMaxBytes,
        uncompressedBytes: portableCipherMaxBytes,
      }).success,
    ).toBe(true);
    expect(
      portableArchiveEntrySchema.safeParse({
        ...entry,
        name: portableEntryName(id(4)),
        compressedBytes: portableCipherMaxBytes + 1,
        uncompressedBytes: portableCipherMaxBytes + 1,
      }).success,
    ).toBe(false);
  });
});
