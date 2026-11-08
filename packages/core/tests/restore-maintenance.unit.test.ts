import { describe, expect, it } from "vitest";
import {
  restoreHousekeepingRequestSchema,
  restoreHousekeepingResultSchema,
} from "../src/restore-maintenance.js";
describe("bounded restore disposal contract", () => {
  it("accepts only the fixed service sweep without caller-selected authority", () => {
    expect(restoreHousekeepingRequestSchema.parse({ limitRows: 256 })).toEqual({
      limitRows: 256,
    });
    for (const value of [
      null,
      {},
      { limitRows: 1 },
      { limitRows: 256, stageId: "private" },
      { limitRows: 256, actorId: "private" },
    ])
      expect(restoreHousekeepingRequestSchema.safeParse(value).success).toBe(
        false,
      );
  });
  it("requires bounded counts consistent with the reported disposition", () => {
    for (const value of [
      { state: "idle", removed: 0 },
      { state: "absent", removed: 1 },
      { state: "absent", removed: 256 },
      { state: "discarding", removed: 256 },
    ])
      expect(restoreHousekeepingResultSchema.parse(value)).toEqual(value);
    for (const value of [
      null,
      { state: "idle", removed: 1 },
      { state: "absent", removed: 0 },
      { state: "absent", removed: 257 },
      { state: "absent", removed: 1.5 },
      { state: "discarding", removed: 255 },
      { state: "absent", removed: 1, stageId: "private" },
    ])
      expect(restoreHousekeepingResultSchema.safeParse(value).success).toBe(
        false,
      );
  });
});
