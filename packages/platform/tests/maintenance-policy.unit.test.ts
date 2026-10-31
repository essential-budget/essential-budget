import { describe, expect, it } from "vitest";
import {
  maintenanceCanStart,
  maintenanceSummarySchema,
} from "../src/server/maintenance-policy.js";
describe("bounded acknowledged-history maintenance policy", () => {
  it("reserves a complete call budget inside the absolute worker deadline", () => {
    for (const value of [0, 39999])
      expect(maintenanceCanStart(value)).toBe(true);
    for (const value of [-1, 40000, NaN, Infinity])
      expect(maintenanceCanStart(value)).toBe(false);
  });
  it("accepts bounded completion or empty skipped/interrupted summaries", () => {
    expect(
      maintenanceSummarySchema.parse({
        state: "complete",
        revisions: 100,
        changes: 1000,
      }),
    ).toEqual({ state: "complete", revisions: 100, changes: 1000 });
    for (const state of ["skipped", "interrupted"]) {
      expect(
        maintenanceSummarySchema.safeParse({ state, revisions: 0, changes: 0 })
          .success,
      ).toBe(true);
      expect(
        maintenanceSummarySchema.safeParse({ state, revisions: 1, changes: 0 })
          .success,
      ).toBe(false);
      expect(
        maintenanceSummarySchema.safeParse({ state, revisions: 0, changes: 1 })
          .success,
      ).toBe(false);
    }
    for (const patch of [
      { revisions: 101 },
      { changes: 1001 },
      { scope: "private" },
    ])
      expect(
        maintenanceSummarySchema.safeParse({
          state: "complete",
          revisions: 0,
          changes: 0,
          ...patch,
        }).success,
      ).toBe(false);
  });
});
