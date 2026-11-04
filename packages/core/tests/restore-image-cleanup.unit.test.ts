import { describe, expect, it } from "vitest";
import {
  restoreImageCleanupClaimSchema,
  restoreImageCleanupRequestSchema,
  restoreImageCleanupFinishRequest,
  requireRestoreImageCleanupFinish,
  requireRestoreImageCleanupLease,
} from "../src/restore-image-cleanup.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lease = {
  objectId: id(1),
  claimToken: id(2),
  claimFence: 1,
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
};
const now = Date.parse("2026-01-02T03:00:00.000Z");
describe("strict retired image cleanup authority", () => {
  it("accepts only exact claims and a current safe lease", () => {
    expect(
      restoreImageCleanupClaimSchema.parse({
        ...lease,
        state: "cleanup-claimed",
      }),
    ).toEqual({ ...lease, state: "cleanup-claimed" });
    for (const state of ["cleanup-idle", "lease-lost"])
      expect(restoreImageCleanupClaimSchema.parse({ state })).toEqual({
        state,
      });
    expect(requireRestoreImageCleanupLease(lease, now)).toEqual(lease);
    expect(() => requireRestoreImageCleanupLease(null, now)).toThrow(
      "invalid_input",
    );
    for (const clock of [
      NaN,
      Infinity,
      -1,
      9007199254740992,
      Date.parse(lease.leaseExpiresAt),
    ])
      expect(() => requireRestoreImageCleanupLease(lease, clock)).toThrow(
        "recovery_failed",
      );
  });
  it("does not accept caller-selected paths, actors or unsafe fences", () => {
    for (const input of [
      { ...lease, actorId: id(3) },
      { ...lease, objectId: "../other" },
      { ...lease, claimFence: 0 },
      { ...lease, claimFence: 9007199254740992 },
    ])
      expect(
        restoreImageCleanupClaimSchema.safeParse({
          ...input,
          state: "cleanup-claimed",
        }).success,
      ).toBe(false);
    expect(
      restoreImageCleanupRequestSchema.safeParse({
        operation: "claim",
        actorId: id(3),
      }).success,
    ).toBe(false);
  });
  it("builds a strict completion request without transferring the lease deadline", () => {
    expect(restoreImageCleanupFinishRequest(lease, true)).toEqual({
      operation: "finish",
      objectId: lease.objectId,
      claimToken: lease.claimToken,
      claimFence: 1,
      absent: true,
    });
    expect(() => restoreImageCleanupFinishRequest(null, true)).toThrow(
      "invalid_input",
    );
  });
  it("accepts exact successful, retry, lost and blocked results", () => {
    for (const absent of [false, true]) {
      const reply = {
        state: absent ? "cleanup-recorded" : "cleanup-retry",
        objectId: lease.objectId,
        nextCheckAt: lease.leaseExpiresAt,
      };
      expect(requireRestoreImageCleanupFinish(lease, absent, reply)).toEqual(
        reply,
      );
    }
    for (const state of ["lease-lost", "cleanup-blocked"])
      expect(requireRestoreImageCleanupFinish(lease, true, { state })).toEqual({
        state,
      });
  });
  it("rejects malformed and substituted completion evidence", () => {
    const reply = {
      state: "cleanup-recorded",
      objectId: lease.objectId,
      nextCheckAt: lease.leaseExpiresAt,
    };
    for (const [input, result] of [
      [null, reply],
      [lease, null],
      [lease, { ...reply, objectId: id(4) }],
      [lease, { ...reply, state: "cleanup-retry" }],
    ])
      expect(() =>
        requireRestoreImageCleanupFinish(input, true, result),
      ).toThrow("invalid_input");
  });
});
