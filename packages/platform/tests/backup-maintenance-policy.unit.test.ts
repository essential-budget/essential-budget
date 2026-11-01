import { describe, expect, it } from "vitest";
import {
  backupHousekeepingRequest,
  backupHousekeepingCounts,
  backupHousekeepingSummarySchema,
  backupMaintenanceRequest,
} from "../src/server/backup-maintenance-policy.js";
const request = {
  operation: "purge-snapshot",
  generationId: "00000000-0000-4000-8000-000000000001",
  limitRows: 256,
};
describe("service housekeeping request boundary", () => {
  it("uses one fixed own-project operation with a bounded receipt", () => {
    expect(backupMaintenanceRequest("a".repeat(20), request)).toEqual({
      url: `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_maintenance`,
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({ request }),
      response: { kind: "worker", status: 200, format: "json", maximum: 16384 },
    });
    expect(() => backupMaintenanceRequest("bad", request)).toThrow(
      "invalid_input",
    );
    for (const input of [
      null,
      { ...request, url: "https://example.invalid" },
      { ...request, limitRows: 257 },
    ])
      expect(() => backupMaintenanceRequest("a".repeat(20), input)).toThrow(
        "invalid_input",
      );
  });
});

describe("automatic housekeeping summary privacy and bounds", () => {
  const idle = {
    state: "housekeeping",
    expired: { state: "downloads-expired", releasedCount: 0 },
    purge: { state: "idle" },
    retirement: { state: "idle" },
    discard: { state: "idle" },
  };
  const zero = {
    expiredDownloads: 0,
    purgedRows: 0,
    retiredEntries: 0,
    discardedEntries: 0,
    closedGenerations: 0,
  };
  it("selects only the fixed service endpoint and rejects untrusted authority", () => {
    const plan = backupHousekeepingRequest("a".repeat(20), { limitRows: 1 });
    expect(plan.url).toBe(
      `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_housekeeping`,
    );
    expect(JSON.parse(plan.body)).toEqual({ request: { limitRows: 1 } });
    expect(plan.response).toEqual({
      kind: "worker",
      status: 200,
      format: "json",
      maximum: 16384,
    });
    for (const input of [
      null,
      { limitRows: 0 },
      { limitRows: 257 },
      { limitRows: 1, url: "https://example.invalid" },
    ])
      expect(() => backupHousekeepingRequest("a".repeat(20), input)).toThrow(
        "invalid_input",
      );
    expect(() => backupHousekeepingRequest("bad", { limitRows: 1 })).toThrow(
      "invalid_input",
    );
  });
  it("reports only confirmed counts, with no internal identifiers or storage absence inference", () => {
    expect(backupHousekeepingCounts(idle)).toEqual(zero);
    const id = request.generationId;
    expect(
      backupHousekeepingCounts({
        ...idle,
        expired: { state: "downloads-expired", releasedCount: 3 },
        purge: {
          state: "snapshot-purged",
          generationId: id,
          deletedRows: 2,
          purgedRows: 2,
          rowCount: 2,
          complete: true,
        },
        retirement: {
          state: "retirement-progress",
          generationId: id,
          phase: "data",
          removedCount: 4,
        },
        discard: {
          state: "discard-progress",
          generationId: id,
          phase: "staging",
          removedCount: 5,
        },
      }),
    ).toEqual({
      ...zero,
      expiredDownloads: 3,
      purgedRows: 2,
      retiredEntries: 4,
      discardedEntries: 5,
    });
    expect(
      backupHousekeepingCounts({
        ...idle,
        retirement: { state: "generation-unlinked", generationId: id },
        discard: { state: "generation-unlinked", generationId: id },
      }),
    ).toEqual({ ...zero, closedGenerations: 2 });
  });
  it("constrains skipped summaries and preserves partial confirmed work on interruption", () => {
    const base = { ...zero, state: "skipped", objects: "skipped" };
    expect(backupHousekeepingSummarySchema.parse(base)).toEqual(base);
    for (const field of [
      "expiredDownloads",
      "purgedRows",
      "retiredEntries",
      "discardedEntries",
      "closedGenerations",
    ])
      expect(
        backupHousekeepingSummarySchema.safeParse({ ...base, [field]: 1 })
          .success,
      ).toBe(false);
    expect(
      backupHousekeepingSummarySchema.safeParse({
        ...base,
        objects: "cleanup-idle",
      }).success,
    ).toBe(false);
    expect(
      backupHousekeepingSummarySchema.parse({
        ...base,
        state: "interrupted",
        purgedRows: 256,
        objects: "interrupted",
      }),
    ).toMatchObject({ purgedRows: 256 });
    expect(
      backupHousekeepingSummarySchema.parse({
        ...base,
        state: "complete",
        objects: "cleanup-recorded",
      }),
    ).toMatchObject({ objects: "cleanup-recorded" });
    expect(
      backupHousekeepingSummarySchema.safeParse({
        ...base,
        state: "complete",
        purgedRows: 257,
      }).success,
    ).toBe(false);
    expect(
      backupHousekeepingSummarySchema.safeParse({
        ...base,
        generationId: request.generationId,
      }).success,
    ).toBe(false);
  });
});
