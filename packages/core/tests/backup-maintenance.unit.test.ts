import { describe, expect, it } from "vitest";
import {
  backupMaintenanceRequestSchema,
  backupMaintenanceResultSchema,
  requireBackupMaintenanceReceipt,
} from "../src/backup-maintenance.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = {
  operation: "purge-snapshot",
  generationId: id(1),
  limitRows: 100,
};
const partial = {
  state: "snapshot-purged",
  generationId: id(1),
  deletedRows: 100,
  purgedRows: 100,
  rowCount: 300,
  complete: false,
};
describe("bounded published-snapshot housekeeping", () => {
  it("accepts bounded requests, partial progress, completion and exact no-op replay", () => {
    for (const limitRows of [1, 256])
      expect(
        backupMaintenanceRequestSchema.parse({ ...request, limitRows }),
      ).toMatchObject({ limitRows });
    expect(requireBackupMaintenanceReceipt(request, partial)).toEqual(partial);
    const complete = { ...partial, purgedRows: 300, complete: true };
    expect(requireBackupMaintenanceReceipt(request, complete)).toEqual(
      complete,
    );
    expect(
      requireBackupMaintenanceReceipt(request, { ...complete, deletedRows: 0 }),
    ).toEqual({ ...complete, deletedRows: 0 });
    expect(
      requireBackupMaintenanceReceipt(request, { state: "unavailable" }),
    ).toEqual({ state: "unavailable" });
  });
  it("refuses unsafe limits, unknown operations and forged authority", () => {
    for (const input of [
      null,
      { ...request, limitRows: 0 },
      { ...request, limitRows: 257 },
      { ...request, limitRows: 1.5 },
      { ...request, generationId: "bad" },
      { ...request, operation: "delete-generation" },
      { ...request, actorId: id(2) },
    ])
      expect(backupMaintenanceRequestSchema.safeParse(input).success).toBe(
        false,
      );
    expect(() => requireBackupMaintenanceReceipt(null, partial)).toThrow(
      "invalid_input",
    );
  });
  it("binds cumulative counts, request scope and the exact operational bound", () => {
    for (const reply of [
      null,
      { ...partial, deletedRows: 101, purgedRows: 101 },
      { ...partial, generationId: id(2) },
      { ...partial, deletedRows: 101 },
      { ...partial, purgedRows: 301 },
      { ...partial, complete: true },
      { ...partial, purgedRows: 300, complete: false },
      { ...partial, rowCount: 0 },
      { ...partial, purgedRows: Number.MAX_SAFE_INTEGER + 1 },
      { ...partial, extra: true },
    ])
      expect(() => requireBackupMaintenanceReceipt(request, reply)).toThrow(
        "invalid_input",
      );
    expect(
      backupMaintenanceResultSchema.safeParse({
        state: "unavailable",
        generationId: id(1),
      }).success,
    ).toBe(false);
  });
});
