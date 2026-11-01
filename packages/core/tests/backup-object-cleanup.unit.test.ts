import { describe, expect, it } from "vitest";
import {
  backupCleanupClaimSchema,
  backupCleanupRequestSchema,
  backupCleanupFinishRequest,
  requireBackupCleanupFinish,
} from "../src/backup-object-cleanup.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lease = {
  generationId: id(1),
  objectId: id(2),
  claimToken: id(3),
  claimFence: 1,
  leaseExpiresAt: "2026-11-01T12:00:30.000Z",
};
const receipt = {
  state: "cleanup-recorded",
  generationId: id(1),
  objectId: id(2),
  nextCheckAt: "2026-11-01T13:00:00.000Z",
};
describe("abandoned-object cleanup lease and receipt contracts", () => {
  it("accepts fixed service claims and exact token-bound finish requests", () => {
    expect(backupCleanupRequestSchema.parse({ operation: "claim" })).toEqual({
      operation: "claim",
    });
    for (const absent of [true, false])
      expect(backupCleanupFinishRequest(lease, absent)).toEqual({
        operation: "finish",
        generationId: lease.generationId,
        objectId: lease.objectId,
        claimToken: lease.claimToken,
        claimFence: 1,
        absent,
      });
    expect(
      backupCleanupClaimSchema.parse({ ...lease, state: "cleanup-claimed" }),
    ).toEqual({ ...lease, state: "cleanup-claimed" });
    for (const state of ["cleanup-idle", "lease-lost"])
      expect(backupCleanupClaimSchema.parse({ state })).toEqual({ state });
    expect(() => backupCleanupFinishRequest(null, true)).toThrow(
      "invalid_input",
    );
  });
  it("refuses arbitrary locations, unsafe fences and untrusted control fields", () => {
    for (const input of [
      null,
      { operation: "claim", bucket: "eb-images" },
      { operation: "delete" },
      { ...backupCleanupFinishRequest(lease, true), claimFence: 0 },
      {
        ...backupCleanupFinishRequest(lease, true),
        claimFence: Number.MAX_SAFE_INTEGER + 1,
      },
      { ...backupCleanupFinishRequest(lease, true), absent: "true" },
      { ...backupCleanupFinishRequest(lease, true), claimToken: "bad" },
    ])
      expect(backupCleanupRequestSchema.safeParse(input).success).toBe(false);
    for (const input of [
      { ...lease, state: "cleanup-claimed", objectId: "bad" },
      { ...lease, state: "cleanup-claimed", leaseExpiresAt: "yesterday" },
      { state: "cleanup-idle", claimToken: id(3) },
    ])
      expect(backupCleanupClaimSchema.safeParse(input).success).toBe(false);
  });
  it("binds every successful receipt to the claimed identity and actual absence result", () => {
    expect(requireBackupCleanupFinish(lease, true, receipt)).toEqual(receipt);
    expect(
      requireBackupCleanupFinish(lease, false, {
        ...receipt,
        state: "cleanup-retry",
      }),
    ).toEqual({ ...receipt, state: "cleanup-retry" });
    for (const state of ["lease-lost", "cleanup-blocked"])
      expect(requireBackupCleanupFinish(lease, true, { state })).toEqual({
        state,
      });
    for (const result of [
      null,
      { ...receipt, generationId: id(4) },
      { ...receipt, objectId: id(4) },
      { ...receipt, state: "cleanup-retry" },
      { ...receipt, nextCheckAt: "bad" },
      { ...receipt, deleted: true },
    ])
      expect(() => requireBackupCleanupFinish(lease, true, result)).toThrow(
        "invalid_input",
      );
    expect(() => requireBackupCleanupFinish(lease, false, receipt)).toThrow(
      "invalid_input",
    );
    expect(() => requireBackupCleanupFinish(null, true, receipt)).toThrow(
      "invalid_input",
    );
  });
});
