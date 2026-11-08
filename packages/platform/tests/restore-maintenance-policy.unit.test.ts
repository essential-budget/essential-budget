import { describe, expect, it } from "vitest";
import {
  restoreHousekeepingRequest,
  restoreHousekeepingSummarySchema,
} from "../src/server/restore-maintenance-policy.js";
describe("private restore maintenance policy", () => {
  it("fixes the trusted endpoint, method, input and response bounds", () => {
    expect(
      restoreHousekeepingRequest("a".repeat(20), { limitRows: 256 }),
    ).toEqual({
      url: `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_portable_restore_housekeeping`,
      method: "POST",
      contentType: "application/json",
      body: '{"request":{"limitRows":256}}',
      response: { kind: "worker", status: 200, format: "json", maximum: 2048 },
    });
    expect(() => restoreHousekeepingRequest("a".repeat(20), {})).toThrow();
    expect(() =>
      restoreHousekeepingRequest("https://example.invalid", { limitRows: 256 }),
    ).toThrow();
  });
  it("reports bounded counts and requires truly skipped work to have no effects", () => {
    const skipped = {
      state: "skipped",
      purgedRows: 0,
      closedStages: 0,
      objects: "skipped",
    };
    expect(restoreHousekeepingSummarySchema.parse(skipped)).toEqual(skipped);
    for (const objects of [
      "cleanup-idle",
      "lease-lost",
      "cleanup-blocked",
      "cleanup-recorded",
      "cleanup-retry",
      "interrupted",
      "skipped",
    ])
      expect(
        restoreHousekeepingSummarySchema.safeParse({
          state: "complete",
          purgedRows: 256,
          closedStages: 1,
          objects,
        }).success,
      ).toBe(true);
    for (const value of [
      { ...skipped, purgedRows: 1 },
      { ...skipped, closedStages: 1 },
      { ...skipped, objects: "cleanup-idle" },
      { ...skipped, state: "complete", purgedRows: 257 },
      { ...skipped, state: "interrupted", closedStages: 2 },
      { ...skipped, claimToken: "private" },
    ])
      expect(restoreHousekeepingSummarySchema.safeParse(value).success).toBe(
        false,
      );
  });
});
