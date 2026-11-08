import { describe, expect, it } from "vitest";
import {
  restoreImageCleanupRpcRequest,
  restoreImageCleanupDeleteRequest,
  restoreImageCleanupReadRequest,
} from "../src/server/restore-image-cleanup-policy.js";
const reference = "a".repeat(20),
  origin = `https://${reference}.supabase.co`;
const lease = {
  objectId: "00000000-0000-4000-8000-000000000001",
  claimToken: "00000000-0000-4000-8000-000000000002",
  claimFence: 1,
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
};
describe("fixed retired-image cleanup service destinations", () => {
  it("binds the RPC, exact deletion and bounded absence read", () => {
    expect(
      restoreImageCleanupRpcRequest(reference, { operation: "claim" }),
    ).toMatchObject({
      url: `${origin}/rest/v1/rpc/fn_portable_restore_image_cleanup`,
      method: "POST",
      body: JSON.stringify({ request: { operation: "claim" } }),
    });
    expect(restoreImageCleanupDeleteRequest(reference, lease)).toMatchObject({
      url: `${origin}/storage/v1/object/eb-images`,
      method: "DELETE",
      body: JSON.stringify({ prefixes: [lease.objectId] }),
    });
    expect(restoreImageCleanupReadRequest(reference, lease)).toEqual({
      url: `${origin}/storage/v1/object/authenticated/eb-images/${lease.objectId}`,
      method: "GET",
      response: { kind: "storage-read", maximum: 201 },
    });
  });
  it("refuses arbitrary cleanup authority and invalid project origins", () => {
    expect(() =>
      restoreImageCleanupRpcRequest(reference, {
        operation: "claim",
        actorId: lease.objectId,
      }),
    ).toThrow("invalid_input");
    for (const request of [
      restoreImageCleanupDeleteRequest,
      restoreImageCleanupReadRequest,
    ]) {
      expect(() =>
        request(reference, { ...lease, objectId: "../other" }),
      ).toThrow("invalid_input");
      expect(() => request("untrusted/target", lease)).toThrow();
    }
  });
});
