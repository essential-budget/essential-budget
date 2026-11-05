import { describe, expect, it, vi } from "vitest";
import {
  backupImageReferenceSchema,
  backupDownloadReferenceSchema,
  validateCapturedBackupImage,
  validateCapturedImageBytes,
} from "../src/backup-export-image.js";
import { id } from "./fixtures.js";
const image = () =>
  Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGPUqr7EAAZMEGre2moAHaEDQSXYbkQAAAAASUVORK5CYII=",
    ),
    (c) => c.charCodeAt(0),
  );
const reference = {
  operation: "image",
  generationId: id(1),
  objectId: id(2),
  metadata: {
    mimeType: "image/png",
    byteSize: 77,
    sha256: "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
    width: 3,
    height: 2,
  },
};
describe("copying confirmed captured backup images", () => {
  it("shares exact confirmed image byte validation without fabricating a generation", async () => {
    const expected = {
        objectId: reference.objectId,
        metadata: reference.metadata,
      },
      bytes = image();
    expect(await validateCapturedImageBytes(expected, bytes)).toEqual(bytes);
    for (const value of [
      null,
      { ...expected, generationId: id(9) },
      { ...expected, objectId: "bad" },
    ])
      await expect(validateCapturedImageBytes(value, bytes)).rejects.toThrow(
        "invalid_image",
      );
  });

  it.each(["hash", "signature"])(
    "clears its owned image copy after %s refusal without changing caller bytes",
    async (failure) => {
      const input = image();
      if (failure === "signature") input[0] = 0;
      const original = input.slice(),
        descriptor = {
          ...reference,
          metadata: { ...reference.metadata, sha256: "0".repeat(64) },
        };
      const slice = vi.spyOn(Uint8Array.prototype, "slice");
      try {
        await expect(
          validateCapturedBackupImage(descriptor, input),
        ).rejects.toThrow("invalid_image");
        expect(slice).toHaveBeenCalled();
        const owned: unknown = slice.mock.results[0]!.value;
        if (!(owned instanceof Uint8Array))
          throw new Error("Expected owned image bytes");
        expect(owned.every((byte) => byte === 0)).toBe(true);
        expect(input).toEqual(original);
      } finally {
        slice.mockRestore();
      }
    },
  );

  it("checks exact bytes and retains a private snapshot across async hashing", async () => {
    const input = image(),
      expected = image(),
      descriptor = structuredClone(reference);
    const pending = validateCapturedBackupImage(descriptor, input);
    input.fill(0);
    descriptor.metadata.sha256 = "b".repeat(64);
    expect(await pending).toEqual({ reference, bytes: expected });
    const larger = new Uint8Array(100);
    larger.set(expected, 10);
    expect(
      (await validateCapturedBackupImage(reference, larger.subarray(10, 87)))
        .bytes,
    ).toEqual(expected);
  });
  it("rejects invalid references, nonowned buffers, incorrect size and changed digest", async () => {
    for (const input of [
      null,
      "bytes",
      new Uint8Array(new SharedArrayBuffer(77)),
      new Uint8Array(78),
      image().subarray(1),
    ])
      await expect(
        validateCapturedBackupImage(reference, input),
      ).rejects.toThrow("invalid_image");
    await expect(validateCapturedBackupImage(null, image())).rejects.toThrow(
      "invalid_image",
    );
    await expect(
      validateCapturedBackupImage(
        {
          ...reference,
          metadata: { ...reference.metadata, sha256: "b".repeat(64) },
        },
        image(),
      ),
    ).rejects.toThrow("invalid_image");
    await expect(
      validateCapturedBackupImage(reference, new Uint8Array(77)),
    ).rejects.toThrow("invalid_image");
    await expect(
      validateCapturedBackupImage(
        {
          ...reference,
          metadata: { ...reference.metadata, mimeType: "image/jpeg" },
        },
        image(),
      ),
    ).rejects.toThrow("invalid_image");
  });
  it("keeps captured image references separate from ciphertext and rejects unsafe metadata", () => {
    expect(backupImageReferenceSchema.parse(reference)).toEqual(reference);
    expect(backupDownloadReferenceSchema.parse(reference)).toEqual(reference);
    const cipher = {
      id: id(3),
      generationId: id(1),
      ciphertextBytes: 512,
      ciphertextSha256: "a".repeat(64),
    };
    expect(backupDownloadReferenceSchema.parse(cipher)).toEqual(cipher);
    for (const input of [
      { ...reference, objectId: "bad" },
      { ...reference, operation: "read" },
      { ...reference, url: "https://example.invalid" },
      { ...reference, metadata: { ...reference.metadata, byteSize: 2097153 } },
      {
        ...reference,
        metadata: { ...reference.metadata, width: 16384, height: 16384 },
      },
      {
        ...reference,
        metadata: { ...reference.metadata, mimeType: "image/svg+xml" },
      },
      { ...cipher, ...reference },
    ])
      expect(backupDownloadReferenceSchema.safeParse(input).success).toBe(
        false,
      );
  });
});
