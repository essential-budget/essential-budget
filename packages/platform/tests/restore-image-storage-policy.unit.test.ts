import { describe, expect, it } from "vitest";
import {
  restoreImageStorageRequest,
  requireRestoreImageUploadReply,
} from "../src/server/restore-image-storage-policy.js";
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
describe("allocated restore image storage destinations", () => {
  it("binds both storage operations to the configured origin and allocated image ID", () => {
    const origin = `https://${"a".repeat(20)}.supabase.co`;
    expect(restoreImageStorageRequest("a".repeat(20), "read", work)).toEqual({
      url: `${origin}/storage/v1/object/authenticated/eb-images/${id(3)}`,
      method: "GET",
      response: { kind: "image-read", mimeType: "image/png" },
    });
    expect(restoreImageStorageRequest("a".repeat(20), "upload", work)).toEqual({
      url: `${origin}/storage/v1/object/eb-images/${id(3)}`,
      method: "POST",
      response: { kind: "storage-write" },
    });
    expect(() =>
      restoreImageStorageRequest("a".repeat(20), "upload", null),
    ).toThrow("invalid_input");
    expect(() =>
      restoreImageStorageRequest("a".repeat(20), "delete" as never, work),
    ).toThrow("invalid_input");
    expect(() =>
      restoreImageStorageRequest("invalid/target", "read", work),
    ).toThrow();
  });
  it("requires an upload receipt for exactly the reserved object", () => {
    expect(
      requireRestoreImageUploadReply(work, { Key: `eb-images/${id(3)}` }),
    ).toBeUndefined();
    expect(
      requireRestoreImageUploadReply(work, {
        Key: `eb-images/${id(3)}`,
        Id: id(5),
      }),
    ).toBeUndefined();
    for (const [input, reply] of [
      [null, {}],
      [work, null],
      [work, { Key: `eb-images/${id(4)}` }],
      [work, { Key: `eb-backups/${id(3)}` }],
    ])
      expect(() => requireRestoreImageUploadReply(input, reply)).toThrow(
        "transport_outcome_unknown",
      );
  });
});
