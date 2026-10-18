import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../src/server/image-validation.js";

const require = createRequire(import.meta.url);
const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`./fixtures/images/${name}`, import.meta.url)),
  );

describe("trusted image validation with the actual WebAssembly decoder", () => {
  beforeAll(async () => {
    await initializeImageValidator(
      readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
    );
  });

  it.each(["png", "jpeg", "webp"])(
    "decodes synthetic %s and hashes the exact immutable bytes",
    async (format) => {
      const bytes = fixture(`rgb.${format}`);
      const original = bytes.slice();
      const pending = validateImageBytes(bytes, `image/${format}`);
      bytes.fill(0);
      const result = await pending;
      expect(result.bytes).toEqual(original);
      expect(result.bytes).not.toBe(bytes);
      expect(result.metadata).toEqual({
        mimeType: `image/${format}`,
        byteSize: original.length,
        width: 3,
        height: 2,
        sha256: createHash("sha256").update(original).digest("hex"),
      });
    },
  );

  it("snapshots indexed bytes before preflight without invoking a caller's iterator", async () => {
    const original = fixture("rgb.png");
    const animated = fixture("animated.png");
    class RedirectedBytes extends Uint8Array {
      override [Symbol.iterator]() {
        return animated.values();
      }
    }
    const input = new RedirectedBytes(original.length + 8);
    input.set(original, 4);
    const result = await validateImageBytes(input.subarray(4, -4), "image/png");
    expect(result.bytes).toEqual(original);
    expect(result.metadata.sha256).toBe(
      createHash("sha256").update(original).digest("hex"),
    );
    expect(result.metadata.byteSize).toBe(original.length);
  });

  it("accepts the full pixel boundary while refusing decompression dimensions beyond it", async () => {
    const result = await validateImageBytes(
      fixture("boundary.png"),
      "image/png",
    );
    expect(result.metadata.width).toBe(4096);
    expect(result.metadata.height).toBe(4096);
    await expect(
      validateImageBytes(fixture("over-area.png"), "image/png"),
    ).rejects.toThrow("invalid_image");
    await expect(
      validateImageBytes(fixture("over-width.png"), "image/png"),
    ).rejects.toThrow("invalid_image");
  });

  it("refuses corrupt pixel data even when the complete envelope survives", async () => {
    for (const format of ["png", "jpeg", "webp"]) {
      const bytes = fixture(`rgb.${format}`);
      bytes.fill(0, 20, bytes.length - 12);
      await expect(
        validateImageBytes(bytes, `image/${format}`),
      ).rejects.toThrow("invalid_image");
    }
    await expect(
      validateImageBytes(fixture("rgb.png"), "image/jpeg"),
    ).rejects.toThrow("invalid_image");
    await expect(
      validateImageBytes(new Uint8Array(2097153), "image/png"),
    ).rejects.toThrow("image_size");
    expect(
      (await validateImageBytes(fixture("rgb.png"), "image/png")).metadata
        .width,
    ).toBe(3);
  });

  it("refuses animated frame lists under the single-image resource policy", async () => {
    await expect(
      validateImageBytes(fixture("animated.png"), "image/png"),
    ).rejects.toThrow("invalid_image");
    await expect(
      validateImageBytes(fixture("animated.webp"), "image/webp"),
    ).rejects.toThrow("invalid_image");
  });

  it("remains usable through concurrent digests and repeated decoder failures", async () => {
    for (let index = 0; index < 10; index++) {
      await expect(
        validateImageBytes(fixture("over-area.png"), "image/png"),
      ).rejects.toThrow("invalid_image");
    }
    const results = await Promise.all(
      Array.from({ length: 3 }, () =>
        validateImageBytes(fixture("boundary.png"), "image/png"),
      ),
    );
    expect(results.every((result) => result.metadata.width === 4096)).toBe(
      true,
    );
  });
});
