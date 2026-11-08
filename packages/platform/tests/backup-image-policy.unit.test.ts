import { describe, expect, it } from "vitest";
import { backupImageReadRequest } from "../src/server/backup-image-policy.js";
const work = {
  state: "image-ready",
  generationId: "00000000-0000-4000-8000-000000000001",
  objectId: "00000000-0000-4000-8000-000000000002",
  position: 1,
  metadata: {
    mimeType: "image/png",
    byteSize: 100,
    sha256: "a".repeat(64),
    width: 5,
    height: 5,
  },
};
describe("captured immutable image requests", () => {
  it("owns the canonical project/object path and exact response MIME", () => {
    expect(backupImageReadRequest("a".repeat(20), work)).toEqual({
      url: `https://${"a".repeat(20)}.supabase.co/storage/v1/object/authenticated/eb-images/${work.objectId}`,
      method: "GET",
      response: { kind: "image-read", mimeType: "image/png" },
    });
    for (const value of [
      null,
      { ...work, state: "image-verified" },
      { ...work, objectId: "../other" },
      { ...work, token: "secret" },
    ])
      expect(() => backupImageReadRequest("a".repeat(20), value)).toThrow(
        "invalid_input",
      );
    expect(() => backupImageReadRequest("example.invalid", work)).toThrow();
  });
});
