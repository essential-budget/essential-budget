import { describe, expect, it } from "vitest";
import {
  readPersonalArchiveImages,
  personalImageRowMaxBytes,
} from "../src/personal-archive-images.js";
import { id } from "./fixtures.js";
const row = {
  id: id(1),
  owner_user_id: id(2),
  budget_id: null,
  kind: "image",
  state: "confirmed",
  mime_type: "image/png",
  sha256: "a".repeat(64),
  byte_size: "2097152",
  width: 4096,
  height: 4096,
  confirmed_at: "2026-01-01T00:00:00.123456Z",
  created_at: "2026-01-01T00:00:00.000001Z",
};
const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value) + "\n");
const empty = new Uint8Array(0);
describe("captured personal image row framing", () => {
  it("recovers every split position and exact maximum metadata without changing caller bytes", () => {
    const bytes = encode(row),
      original = bytes.slice();
    expect(bytes.length).toBeLessThan(personalImageRowMaxBytes);
    for (let at = 1; at < bytes.length; at++) {
      const first = readPersonalArchiveImages(
        bytes.subarray(0, at),
        empty,
        id(2),
      );
      expect(first.images).toEqual([]);
      const second = readPersonalArchiveImages(
        bytes.subarray(at),
        first.remainder,
        id(2),
      );
      expect(second).toEqual({
        images: [
          {
            objectId: id(1),
            metadata: {
              mimeType: "image/png",
              byteSize: 2097152,
              sha256: row.sha256,
              width: 4096,
              height: 4096,
            },
          },
        ],
        remainder: empty,
      });
      expect(first.remainder).toEqual(bytes.subarray(0, at));
    }
    expect(bytes).toEqual(original);
  });
  it("keeps only a bounded suffix and refuses more than 256 complete rows", () => {
    const text = new TextDecoder().decode(encode(row));
    const value = readPersonalArchiveImages(
      new TextEncoder().encode(text.repeat(256) + "{"),
      empty,
      id(2),
    );
    expect(value.images).toHaveLength(256);
    expect(value.remainder).toEqual(new Uint8Array([123]));
    expect(() =>
      readPersonalArchiveImages(
        new TextEncoder().encode(text.repeat(257)),
        empty,
        id(2),
      ),
    ).toThrow();
  });
  it("refuses foreign, budget, non-image, unconfirmed, malformed or excessive metadata", () => {
    for (const change of [
      { owner_user_id: id(3) },
      { budget_id: id(3) },
      { kind: "document" },
      { state: "pending" },
      { mime_type: "text/plain" },
      { byte_size: "2097153" },
      { byte_size: "01" },
      { byte_size: "-1" },
      { byte_size: "99999999" },
      { width: 0 },
      { width: 16385 },
      { height: 4097 },
      { sha256: "bad" },
      { created_at: "2026-01-01" },
      { confirmed_at: null },
      { secret: "synthetic" },
    ])
      expect(() =>
        readPersonalArchiveImages(encode({ ...row, ...change }), empty, id(2)),
      ).toThrow();
    for (const bytes of [
      new Uint8Array([10]),
      new Uint8Array([255, 10]),
      new TextEncoder().encode("bad\n"),
    ])
      expect(() => readPersonalArchiveImages(bytes, empty, id(2))).toThrow();
  });
  it("rejects shared or excessive buffers and prevents unbounded partial records", () => {
    for (const [input, previous] of [
      [empty, empty],
      [new Uint8Array(4194305), empty],
      [new Uint8Array(new SharedArrayBuffer(1)), empty],
      [new Uint8Array([123]), new Uint8Array(new SharedArrayBuffer(1))],
      [new Uint8Array([123]), new Uint8Array(personalImageRowMaxBytes)],
      [new Uint8Array(personalImageRowMaxBytes + 1).fill(123), empty],
      [new Uint8Array(personalImageRowMaxBytes).fill(123), empty],
    ])
      expect(() =>
        readPersonalArchiveImages(input!, previous!, id(2)),
      ).toThrow();
    expect(() =>
      readPersonalArchiveImages(encode(row), empty, "bad"),
    ).toThrow();
  });
});
