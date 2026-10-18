import { describe, expect, it } from "vitest";
import {
  IMAGE_MAX_BYTES,
  imageContainerFormat,
  imageDigestHex,
  imageDimensionsSchema,
  imageMetadataSchema,
  imageMimeSchema,
} from "../src/images.js";

const png = new Uint8Array(45);
png.set([137, 80, 78, 71, 13, 10, 26, 10]);
png.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
png.set([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130], 33);
const jpeg = Uint8Array.from([255, 216, 255, 217]);
const webp = Uint8Array.from([
  82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32, 0, 0, 0, 0,
]);

describe("image trust-boundary policy", () => {
  it("recognizes only complete allowed containers without claiming pixel validation", () => {
    expect(imageContainerFormat(png, "image/png")).toBe("PNG");
    expect(imageContainerFormat(jpeg, "image/jpeg")).toBe("JPEG");
    expect(imageContainerFormat(webp, "image/webp")).toBe("WEBP");
    const wrapped = new Uint8Array(28);
    wrapped.set(webp, 4);
    expect(imageContainerFormat(wrapped.subarray(4, 24), "image/webp")).toBe(
      "WEBP",
    );
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it("refuses mismatched signatures, truncated containers and appended payloads", () => {
    for (const [bytes, mime] of [
      [png, "image/jpeg"],
      [jpeg, "image/png"],
      [webp, "image/png"],
      [png, "image/svg+xml"],
      [png, "image/PNG"],
      [png, "image/png; charset=utf-8"],
      [png.slice(0, 20), "image/png"],
      [jpeg.slice(0, 3), "image/jpeg"],
      [webp.slice(0, 12), "image/webp"],
    ] as const)
      expect(() => imageContainerFormat(bytes, mime)).toThrow("invalid_image");
    for (const [original, mime, offsets] of [
      [png, "image/png", [0, 7, 33, 44]],
      [jpeg, "image/jpeg", [0, 2, 3]],
      [webp, "image/webp", [0, 4, 8, 11]],
    ] as const) {
      for (const offset of offsets) {
        const bytes = original.slice();
        bytes[offset] = bytes[offset]! ^ 1;
        expect(() => imageContainerFormat(bytes, mime)).toThrow(
          "invalid_image",
        );
      }
      const appended = new Uint8Array(original.length + 1);
      appended.set(original);
      expect(() => imageContainerFormat(appended, mime)).toThrow(
        "invalid_image",
      );
    }
  });

  it("enforces the actual byte cap including empty and exact-boundary data", () => {
    expect(() => imageContainerFormat(new Uint8Array(), "image/png")).toThrow(
      "image_size",
    );
    expect(() =>
      imageContainerFormat(new Uint8Array(IMAGE_MAX_BYTES + 1), "image/png"),
    ).toThrow("image_size");
    const maximum = new Uint8Array(IMAGE_MAX_BYTES);
    maximum.set(png.subarray(0, 8));
    new DataView(maximum.buffer).setUint32(8, maximum.length - 32);
    maximum.set([73, 68, 65, 84], 12);
    maximum.set(png.subarray(33), maximum.length - 12);
    expect(imageContainerFormat(maximum, "image/png")).toBe("PNG");
  });

  it("rejects animation chunks and malformed PNG framing without scanning pixel payloads", () => {
    for (const type of ["acTL", "fcTL", "fdAT"]) {
      const animated = new Uint8Array(57);
      animated.set(png.subarray(0, 33));
      animated.set(new TextEncoder().encode(type), 37);
      animated.set(png.subarray(33), 45);
      expect(() => imageContainerFormat(animated, "image/png")).toThrow(
        "invalid_image",
      );
    }
    for (const length of [14, 4294967295]) {
      const malformed = png.slice();
      new DataView(malformed.buffer).setUint32(8, length);
      expect(() => imageContainerFormat(malformed, "image/png")).toThrow(
        "invalid_image",
      );
    }
    const payload = new Uint8Array(61);
    payload.set(png.subarray(0, 33));
    new DataView(payload.buffer).setUint32(33, 4);
    payload.set(new TextEncoder().encode("IDATacTL"), 37);
    payload.set(png.subarray(33), 49);
    expect(imageContainerFormat(payload, "image/png")).toBe("PNG");
    const wrapped = new Uint8Array(49);
    wrapped.set(png, 4);
    expect(imageContainerFormat(wrapped.subarray(4), "image/png")).toBe("PNG");
  });

  it("validates positive integral dimensions and the decoded pixel ceiling", () => {
    for (const dimensions of [
      { width: 4096, height: 4096 },
      { width: 16384, height: 1024 },
      { width: 1, height: 16384 },
    ]) {
      expect(imageDimensionsSchema.parse(dimensions)).toEqual(dimensions);
    }
    for (const dimensions of [
      { width: 4097, height: 4096 },
      { width: 16385, height: 1 },
      { width: 0, height: 1 },
      { width: 1, height: -1 },
      { width: 1.5, height: 1 },
      { width: 1, height: Infinity },
      { width: 1 },
      { width: 1, height: 1, format: "SVG" },
    ])
      expect(imageDimensionsSchema.safeParse(dimensions).success).toBe(false);
  });

  it("requires complete safe metadata and canonical digest/MIME representations", () => {
    const metadata = {
      mimeType: "image/png",
      byteSize: 45,
      sha256: "a".repeat(64),
      width: 3,
      height: 2,
    };
    expect(imageMetadataSchema.parse(metadata)).toEqual(metadata);
    for (const patch of [
      { width: 4097, height: 4096 },
      { byteSize: 0 },
      { byteSize: IMAGE_MAX_BYTES + 1 },
      { byteSize: 1.1 },
      { mimeType: "text/html" },
      { sha256: "A".repeat(64) },
      { sha256: "a".repeat(63) },
      { sha256: "g".repeat(64) },
      { path: "../image" },
    ])
      expect(
        imageMetadataSchema.safeParse({ ...metadata, ...patch }).success,
      ).toBe(false);
    expect(imageMimeSchema.options).toEqual([
      "image/png",
      "image/jpeg",
      "image/webp",
    ]);
    expect(
      imageDigestHex(Uint8Array.from({ length: 32 }, (_, index) => index)),
    ).toBe("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    expect(() => imageDigestHex(new Uint8Array(31))).toThrow("invalid_image");
    expect(() => imageDigestHex(new Uint8Array(33))).toThrow("invalid_image");
  });
});
