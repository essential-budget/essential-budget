import { describe, expect, it } from "vitest";
import {
  startPortableExport,
  advancePortableExport,
  completePortableExport,
  createPortableExportManifest,
} from "../src/portable-export.js";
import { hostedCatalogManifestSchema } from "../src/backup-catalog.js";
import { budgetPortableKinds } from "../src/portable-manifest.js";
import { portableCiphertextSize } from "../src/portable-cipher.js";
import { id } from "./fixtures.js";
const hash = "a".repeat(64);
const manifest = hostedCatalogManifestSchema.parse({
  format: "essential-budget-hosted-v1",
  contentVersion: 1,
  scope: "budget",
  generationId: id(1),
  sourceId: id(2),
  sourceRevision: 5,
  capturedAt: "2026-11-01T12:00:00.000Z",
  currencyLocked: true,
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: hash,
  },
  firstPage: { id: id(4), ciphertextBytes: 512, ciphertextSha256: hash },
  pageCount: 1,
  dataPartCount: 4,
  imageCount: 1,
  rowCount: 3,
  byteCount: 170,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
    "file-object": 1,
  },
});
const data = (
  position: number,
  entity: string,
  offset: number,
  bytes: number,
  rows: number,
) => ({
  kind: "data",
  id: id(10 + position),
  position,
  entity,
  offset,
  rows,
  plaintextBytes: bytes,
  plaintextSha256: hash,
  ciphertextBytes: portableCiphertextSize(bytes),
  ciphertextSha256: hash,
});
const image = {
  kind: "image-reference",
  objectId: id(1000),
  metadata: {
    mimeType: "image/png",
    byteSize: 9,
    sha256: hash,
    width: 1,
    height: 1,
  },
};
const entries = [
  image,
  data(4, "file-object", 0, 40, 1),
  data(3, "budget-guard", 0, 30, 1),
  data(2, "budget", 40, 60, 1),
  data(1, "budget", 0, 40, 0),
];
function completed() {
  return entries.reduce(
    (state, entry) => advancePortableExport(manifest, state, entry),
    startPortableExport(manifest),
  );
}
describe("bounded reverse portable export accounting", () => {
  it("carries the captured content version through export without relabeling bytes", () => {
    for (const contentVersion of [1, 2, 3]) {
      const captured = { ...manifest, contentVersion };
      expect(
        createPortableExportManifest(captured, completed(), manifest.firstPage)
          .contentVersion,
      ).toBe(contentVersion);
    }
  });
  it("consumes reverse image/data metadata without mutating earlier summaries", () => {
    const first = startPortableExport(manifest),
      captured = structuredClone(first);
    let progress = first;
    for (const entry of entries)
      progress = advancePortableExport(manifest, progress, entry);
    expect(first).toEqual(captured);
    expect(progress).toEqual({
      generationId: id(1),
      nextDataPosition: 0,
      lastImage: id(1000),
      parts: 5,
      images: 1,
      rows: 3,
      bytes: 170,
      contents: { "file-object": 1, "budget-guard": 1, budget: 1 },
      offsets: { "file-object": 0, "budget-guard": 0, budget: 0 },
    });
    const complete = completePortableExport(manifest, progress);
    expect(complete).toEqual(manifest);
    expect(complete).not.toBe(manifest);
    const root = createPortableExportManifest(manifest, progress, {
      id: id(5),
      ciphertextBytes: 700,
      ciphertextSha256: hash,
    });
    expect(root).toMatchObject({
      format: "essential-budget-portable-v1",
      generationId: id(1),
      createdAt: manifest.capturedAt,
      sourceId: id(2),
      currencyLocked: true,
      pageCount: 1,
      partCount: 5,
      imageCount: 1,
      firstPage: { id: id(5) },
      contents: manifest.contents,
      key: manifest.key,
    });
  });
  it("requires exact ordering, limits, fragment continuity and declared entities", () => {
    const first = startPortableExport(manifest),
      withImage = advancePortableExport(manifest, first, image);
    for (const [state, entry] of [
      [{ ...first, generationId: id(99) }, image],
      [withImage, image],
      [withImage, { ...image, objectId: id(1001) }],
      [withImage, { ...image, objectId: id(999) }],
      [first, entries[1]],
      [withImage, entries[2]],
      [{ ...withImage, nextDataPosition: 3 }, image],
      [{ ...first, parts: 5 }, image],
      [{ ...withImage, rows: 3 }, entries[1]],
      [{ ...withImage, bytes: 170 }, entries[1]],
      [{ ...withImage, contents: { "file-object": 1 } }, entries[1]],
      [withImage, data(4, "account", 0, 40, 0)],
      [withImage, { ...data(4, "file-object", 0, 40, 1), unknown: true }],
      [{ ...withImage, offsets: { "file-object": 39 } }, entries[1]],
      [{ ...withImage, offsets: { unknown: 0 } }, entries[1]],
    ])
      expect(() => advancePortableExport(manifest, state, entry)).toThrow();
    const partial = entries
      .slice(0, -1)
      .reduce(
        (state, entry) => advancePortableExport(manifest, state, entry),
        first,
      );
    expect(() =>
      advancePortableExport(manifest, partial, data(1, "budget", 1, 40, 0)),
    ).toThrow("invalid_input");
    expect(() =>
      startPortableExport({
        ...manifest,
        byteCount: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).toThrow();
  });
  it("requires every exact total and offset-zero evidence before producing a root", () => {
    const done = completed();
    const missing = { ...done.offsets };
    delete missing.budget;
    for (const state of [
      { ...done, generationId: id(99) },
      { ...done, nextDataPosition: 1 },
      { ...done, parts: 4 },
      { ...done, images: 0 },
      { ...done, rows: 2 },
      { ...done, bytes: 169 },
      { ...done, contents: { ...done.contents, budget: 0 } },
      { ...done, offsets: { ...done.offsets, budget: 1 } },
      { ...done, offsets: missing },
      { ...done, offsets: { ...done.offsets, account: 0 } },
      { ...done, unexpected: true },
    ])
      expect(() => completePortableExport(manifest, state)).toThrow();
    expect(() =>
      createPortableExportManifest(
        manifest,
        startPortableExport(manifest),
        manifest.firstPage,
      ),
    ).toThrow();
    expect(() =>
      createPortableExportManifest(manifest, done, {
        ...manifest.firstPage,
        ciphertextSha256: "invalid",
      }),
    ).toThrow();
  });
  it("projects multiple bounded pages and permits a captured source without images", () => {
    const large = hostedCatalogManifestSchema.parse({
      ...manifest,
      dataPartCount: 256,
      byteCount: 256,
      pageCount: 2,
    });
    let progress = advancePortableExport(
      large,
      startPortableExport(large),
      image,
    );
    for (let position = 256; position >= 1; position--) {
      const kind =
        position === 256
          ? "file-object"
          : position === 255
            ? "budget-guard"
            : "budget";
      progress = advancePortableExport(
        large,
        progress,
        data(
          position,
          kind,
          position >= 255 ? 0 : position - 1,
          1,
          position >= 254 ? 1 : 0,
        ),
      );
    }
    expect(
      createPortableExportManifest(large, progress, manifest.firstPage),
    ).toMatchObject({ pageCount: 2, partCount: 257 });
    const emptyImages = hostedCatalogManifestSchema.parse({
      ...manifest,
      dataPartCount: 2,
      imageCount: 0,
      rowCount: 2,
      byteCount: 100,
      contents: { ...manifest.contents, "file-object": 0 },
    });
    let withoutImages = startPortableExport(emptyImages);
    withoutImages = advancePortableExport(
      emptyImages,
      withoutImages,
      data(2, "budget-guard", 0, 50, 1),
    );
    withoutImages = advancePortableExport(
      emptyImages,
      withoutImages,
      data(1, "budget", 0, 50, 1),
    );
    expect(
      createPortableExportManifest(
        emptyImages,
        withoutImages,
        manifest.firstPage,
      ).imageCount,
    ).toBe(0);
  });
});
