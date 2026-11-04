import { describe, expect, it } from "vitest";
import {
  requireRestoreImageWork,
  requireRestoreImageReceipt,
  requireRestoreImageMetadata,
  restoreImageRequestSchema,
} from "../src/portable-restore-image.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = { stageId: id(1), sourceObjectId: id(2) };
const metadata = {
  mimeType: "image/png" as const,
  sha256: "a".repeat(64),
  byteSize: 100,
  width: 5,
  height: 5,
};
const work = {
  ...request,
  state: "image-reserved" as const,
  objectId: id(3),
  metadata,
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
};
const now = Date.parse("2026-01-02T03:00:00.000Z");
describe("restore image request and exact receipt policies", () => {
  it("accepts a canonical active work request and exactly bound verification", () => {
    expect(restoreImageRequestSchema.parse(request)).toEqual(request);
    expect(requireRestoreImageWork(work, request, now)).toEqual(work);
    const reply = { ...work, state: "image-verified" as const };
    expect(requireRestoreImageReceipt(reply, work, now)).toEqual(reply);
    expect(requireRestoreImageMetadata(metadata, metadata)).toEqual(metadata);
  });
  it("rejects schema, stage, source and original identity substitution", () => {
    for (const input of [
      null,
      { ...work, extra: true },
      { ...work, stageId: id(4) },
      { ...work, sourceObjectId: id(4) },
      { ...work, objectId: id(2) },
    ])
      expect(() => requireRestoreImageWork(input, request, now)).toThrow(
        "invalid_input",
      );
  });
  it("requires a finite safe clock and a strictly later expiry", () => {
    for (const clock of [
      NaN,
      Infinity,
      -1,
      9007199254740992,
      Date.parse(work.leaseExpiresAt),
      Date.parse(work.leaseExpiresAt) + 1,
    ])
      expect(() => requireRestoreImageWork(work, request, clock)).toThrow(
        "recovery_failed",
      );
  });
  it("compares all metadata fields without accepting extras or unsafe sizes", () => {
    for (const input of [
      null,
      { ...metadata, extra: true },
      { ...metadata, mimeType: "image/jpeg" },
      { ...metadata, byteSize: 101 },
      { ...metadata, sha256: "b".repeat(64) },
      { ...metadata, width: 6 },
      { ...metadata, height: 6 },
    ])
      expect(() => requireRestoreImageMetadata(input, metadata)).toThrow(
        "invalid_image",
      );
  });
  it("requires an exact committed object and unchanged lease and metadata", () => {
    for (const input of [
      work,
      { ...work, state: "image-verified", objectId: id(4) },
      {
        ...work,
        state: "image-verified",
        leaseExpiresAt: "2026-01-02T03:04:06.000Z",
      },
    ])
      expect(() => requireRestoreImageReceipt(input, work, now)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireRestoreImageReceipt(
        {
          ...work,
          state: "image-verified",
          metadata: { ...metadata, sha256: "b".repeat(64) },
        },
        work,
        now,
      ),
    ).toThrow("invalid_image");
  });
});
