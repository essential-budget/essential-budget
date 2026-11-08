import { describe, expect, it } from "vitest";
import {
  startPersonalArchive,
  advancePersonalArchiveData,
  advancePersonalArchiveImage,
  createPersonalArchiveManifest,
} from "../src/personal-archive.js";
import { personalExportContextSchema } from "../src/personal-export.js";
import { personalPortableKinds } from "../src/portable-manifest.js";
import { id } from "./fixtures.js";
const hash = "a".repeat(64);
const capture = personalExportContextSchema.parse({
  exportId: id(1),
  sourceId: id(2),
  scope: "personal-assets",
  capturedAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2026-01-01T01:00:00.000Z",
  rowCount: 3,
  byteCount: 9,
  imageCount: 2,
  contents: {
    ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
    "user-settings": 1,
    "file-object": 2,
  },
});
const key = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: hash,
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
const first = { id: id(4), ciphertextBytes: 500, ciphertextSha256: hash };
const part = (
  entity: string,
  offset: number,
  rows: number,
  byteCount: number,
) => ({
  operation: "read",
  exportId: id(1),
  entity,
  offset,
  rows,
  byteCount,
  bytes: "eAo=",
  sha256: hash,
  next: null,
});
function completed() {
  let state = startPersonalArchive(capture);
  state = advancePersonalArchiveData(
    capture,
    state,
    part("file-object", 0, 1, 3),
  );
  state = advancePersonalArchiveImage(capture, state, id(10));
  state = advancePersonalArchiveData(
    capture,
    state,
    part("file-object", 3, 1, 3),
  );
  state = advancePersonalArchiveImage(capture, state, id(11));
  state = advancePersonalArchiveData(
    capture,
    state,
    part("user-settings", 0, 1, 3),
  );
  return state;
}
describe("bounded personal archive accounting", () => {
  it("retains exact source identity and totals without mutating previous summaries", () => {
    const initial = startPersonalArchive(capture),
      original = structuredClone(initial);
    expect(initial).toEqual({
      exportId: id(1),
      parts: 0,
      images: 0,
      rows: 0,
      bytes: 0,
      contents: {},
      offsets: {},
      lastImage: null,
    });
    advancePersonalArchiveData(capture, initial, part("file-object", 0, 0, 1));
    expect(initial).toEqual(original);
    const state = completed();
    expect(state).toEqual({
      exportId: id(1),
      parts: 5,
      images: 2,
      rows: 3,
      bytes: 9,
      contents: { "file-object": 2, "user-settings": 1 },
      offsets: { "file-object": 6, "user-settings": 3 },
      lastImage: id(11),
    });
    expect(createPersonalArchiveManifest(capture, state, key, first)).toEqual({
      format: "essential-budget-portable-v1",
      contentVersion: 1,
      scope: "personal-assets",
      generationId: id(1),
      sourceId: id(2),
      createdAt: capture.capturedAt,
      key: { keyId: id(3), recipient: key.recipient, identitySha256: hash },
      firstPage: first,
      pageCount: 1,
      partCount: 5,
      imageCount: 2,
      contents: capture.contents,
    });
    expect(
      createPersonalArchiveManifest(
        capture,
        { ...state, parts: 257 },
        key,
        first,
      ).pageCount,
    ).toBe(2);
  });
  it("refuses wrong capture, offsets, unsupported or over-counted entities and unsafe totals", () => {
    const initial = startPersonalArchive(capture),
      data = part("file-object", 0, 1, 3);
    for (const [state, input] of [
      [{ ...initial, exportId: id(9) }, data],
      [initial, { ...data, exportId: id(9) }],
      [initial, { ...data, entity: "notification" }],
      [initial, { ...data, entity: "budget" }],
      [initial, { ...data, offset: 1 }],
      [initial, { ...data, rows: 4 }],
      [initial, { ...data, byteCount: 10 }],
      [initial, { ...data, rows: 3 }],
      [{ ...initial, parts: Number.MAX_SAFE_INTEGER }, data],
    ])
      expect(() => advancePersonalArchiveData(capture, state, input)).toThrow();
  });
  it("refuses images without completed source rows, duplicate ordering and excess counts", () => {
    const initial = startPersonalArchive(capture),
      state = advancePersonalArchiveData(
        capture,
        initial,
        part("file-object", 0, 2, 6),
      );
    for (const invalid of [
      initial,
      { ...state, exportId: id(9) },
      { ...state, lastImage: id(10) },
      { ...state, lastImage: id(11) },
      { ...state, images: 2 },
      { ...state, contents: { "file-object": 0 } },
      { ...state, parts: Number.MAX_SAFE_INTEGER },
    ])
      expect(() =>
        advancePersonalArchiveImage(capture, invalid, id(10)),
      ).toThrow();
    expect(() => advancePersonalArchiveImage(capture, state, "bad")).toThrow();
  });
  it("refuses incomplete roots or mismatched content inventories and supports no images", () => {
    const state = completed();
    for (const change of [
      { exportId: id(9) },
      { rows: 2 },
      { bytes: 8 },
      { images: 1 },
      { contents: { "user-settings": 1, notification: 2 } },
      { parts: 0 },
    ])
      expect(() =>
        createPersonalArchiveManifest(
          capture,
          { ...state, ...change },
          key,
          first,
        ),
      ).toThrow();
    expect(() =>
      createPersonalArchiveManifest(
        capture,
        state,
        { ...key, encryptedIdentity: "bad" },
        first,
      ),
    ).toThrow();
    expect(() =>
      createPersonalArchiveManifest(capture, state, key, null),
    ).toThrow();
    const plain = {
      ...capture,
      imageCount: 0,
      rowCount: 1,
      byteCount: 3,
      contents: { ...capture.contents, "file-object": 0 },
    };
    const next = advancePersonalArchiveData(
      plain,
      startPersonalArchive(plain),
      part("user-settings", 0, 1, 3),
    );
    expect(
      createPersonalArchiveManifest(plain, next, key, first),
    ).toMatchObject({ partCount: 1, imageCount: 0 });
  });
});
