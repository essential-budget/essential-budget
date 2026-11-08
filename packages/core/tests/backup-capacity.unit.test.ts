import { describe, expect, it } from "vitest";
import { backupCapacityObservationSchema } from "../src/backup-capacity.js";

describe("privileged backup capacity observations", () => {
  const value = {
    availableBytes: 100,
    totalBytes: 200,
    sampledAt: 1800000000000,
  };
  it("preserves exact safe byte counts and an explicit provider observation time", () => {
    expect(backupCapacityObservationSchema.parse(value)).toEqual(value);
    expect(
      backupCapacityObservationSchema.parse({ ...value, availableBytes: 0 }),
    ).toMatchObject({ availableBytes: 0 });
    expect(
      backupCapacityObservationSchema.parse({
        ...value,
        availableBytes: Number.MAX_SAFE_INTEGER,
        totalBytes: Number.MAX_SAFE_INTEGER,
      }),
    ).toMatchObject({ availableBytes: Number.MAX_SAFE_INTEGER });
  });
  it("rejects unsafe, inconsistent, malformed and authority-bearing observations", () => {
    for (const input of [
      null,
      {},
      { ...value, availableBytes: 201 },
      { ...value, availableBytes: -1 },
      { ...value, availableBytes: 0.5 },
      { ...value, totalBytes: 0 },
      { ...value, totalBytes: Infinity },
      { ...value, sampledAt: 0 },
      { ...value, sampledAt: Number.MAX_SAFE_INTEGER + 1 },
      { ...value, availableBytes: "100" },
      { ...value, authorized: true },
    ])
      expect(backupCapacityObservationSchema.safeParse(input).success).toBe(
        false,
      );
  });
});
