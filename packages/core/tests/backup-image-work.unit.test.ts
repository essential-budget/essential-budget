import { describe, expect, it } from "vitest";
import {
  backupImageWorkSchema,
  backupImageResultSchema,
  requireBackupImageMetadata,
  requireBackupImageReceipt,
} from "../src/backup-image-work.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const work = {
  state: "image-ready" as const,
  generationId: id(1),
  objectId: id(2),
  position: 1,
  metadata: {
    mimeType: "image/png" as const,
    byteSize: 100,
    sha256: "a".repeat(64),
    width: 3,
    height: 2,
  },
};
const refusals = [
  "lease-lost",
  "cancelled",
  "denied",
  "capture-required",
  "generation-closed",
  "image-required",
];
describe("captured backup image boundaries", () => {
  it("accepts strict prepared, verified, complete and authority states", () => {
    expect(backupImageWorkSchema.parse(work)).toEqual(work);
    expect(
      backupImageResultSchema.parse({ ...work, state: "image-verified" }),
    ).toEqual({ ...work, state: "image-verified" });
    for (const state of refusals)
      expect(backupImageResultSchema.parse({ state })).toEqual({ state });
    for (const imageCount of [0, Number.MAX_SAFE_INTEGER])
      expect(
        backupImageResultSchema.parse({
          state: "images-complete",
          generationId: id(1),
          imageCount,
        }),
      ).toMatchObject({ imageCount });
    for (const input of [
      { ...work, extra: true },
      { ...work, position: 0 },
      { ...work, position: Number.MAX_SAFE_INTEGER + 1 },
      { ...work, generationId: "bad" },
      { ...work, metadata: { ...work.metadata, byteSize: 2097153 } },
      { ...work, metadata: { ...work.metadata, width: 16384, height: 16384 } },
      { state: "images-complete", generationId: id(1), imageCount: -1 },
      { state: "unknown" },
    ])
      expect(backupImageResultSchema.safeParse(input).success).toBe(false);
  });
  it("owns validated actual metadata and binds all five captured properties", () => {
    const input = { ...work.metadata };
    const result = requireBackupImageMetadata(input, work);
    input.width = 4;
    expect(result).toEqual(work.metadata);
    for (const input of [
      null,
      { ...work.metadata, mimeType: "image/jpeg" },
      { ...work.metadata, byteSize: 99 },
      { ...work.metadata, sha256: "b".repeat(64) },
      { ...work.metadata, width: 4 },
      { ...work.metadata, height: 3 },
    ])
      expect(() => requireBackupImageMetadata(input, work)).toThrow(
        "invalid_image",
      );
  });
  it("requires exact generation, image, position and metadata in committed receipts", () => {
    const reply = { ...work, state: "image-verified" };
    expect(requireBackupImageReceipt(reply, work)).toEqual(reply);
    for (const state of refusals)
      expect(requireBackupImageReceipt({ state }, work)).toEqual({ state });
    for (const input of [
      null,
      work,
      { state: "images-complete", generationId: id(1), imageCount: 1 },
      { ...reply, generationId: id(3) },
      { ...reply, objectId: id(3) },
      { ...reply, position: 2 },
    ])
      expect(() => requireBackupImageReceipt(input, work)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireBackupImageReceipt(
        { ...reply, metadata: { ...work.metadata, width: 4 } },
        work,
      ),
    ).toThrow("invalid_image");
  });
});
