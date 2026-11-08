import { describe, expect, it } from "vitest";
import {
  deliveryShouldStop,
  validateDeliveryFinish,
  deliverySummarySchema,
  workerSummarySchema,
} from "../src/server/delivery-dispatch-policy.js";
describe("bounded delivery decisions", () => {
  it("reserves the final three call budgets inside the invocation deadline", () => {
    expect(deliveryShouldStop(24999, 7)).toBe(false);
    for (const [elapsed, batches] of [
      [25000, 0],
      [0, 8],
      [NaN, 0],
      [Infinity, 0],
      [-1, 0],
    ] as const)
      expect(deliveryShouldStop(elapsed, batches)).toBe(true);
  });
  it("requires exact outcome-correlated acknowledgement counts", () => {
    expect(
      validateDeliveryFinish(2, "accepted", {
        accepted: 1,
        retrying: 0,
        leaseLost: 1,
      }),
    ).toEqual({ accepted: 1, retrying: 0, leaseLost: 1 });
    expect(
      validateDeliveryFinish(2, "retry", {
        accepted: 0,
        retrying: 2,
        leaseLost: 0,
      }),
    ).toEqual({ accepted: 0, retrying: 2, leaseLost: 0 });
    expect(() =>
      validateDeliveryFinish(3, "accepted", {
        accepted: 1,
        retrying: 0,
        leaseLost: 0,
      }),
    ).toThrow();
    expect(() =>
      validateDeliveryFinish(2, "accepted", {
        accepted: 1,
        retrying: 1,
        leaseLost: 0,
      }),
    ).toThrow();
    expect(() =>
      validateDeliveryFinish(2, "retry", {
        accepted: 1,
        retrying: 1,
        leaseLost: 0,
      }),
    ).toThrow();
  });
  it("keeps combined summaries bounded and free of private claim data", () => {
    for (const state of [
      "idle",
      "bounded",
      "retrying",
      "lease-lost",
      "interrupted",
    ])
      expect(
        deliverySummarySchema.parse({ state, batches: 8, accepted: 32 }),
      ).toEqual({ state, batches: 8, accepted: 32 });
    expect(
      workerSummarySchema.parse({
        protocolVersion: 4,
        restoreMaintenance: {
          state: "complete",
          purgedRows: 0,
          closedStages: 0,
          objects: "cleanup-idle",
        },
        backupMaintenance: {
          state: "complete",
          expiredDownloads: 0,
          purgedRows: 0,
          retiredEntries: 0,
          discardedEntries: 0,
          closedGenerations: 0,
          objects: "cleanup-idle",
        },
        job: { state: "idle", batches: 0, processed: 0 },
        delivery: { state: "idle", batches: 0, accepted: 0 },
        maintenance: { state: "complete", revisions: 0, changes: 0 },
      }).protocolVersion,
    ).toBe(4);
    for (const value of [
      { state: "idle", batches: 9, accepted: 0 },
      { state: "idle", batches: 1, accepted: 33 },
      { state: "idle", batches: 1, accepted: 0, claimToken: "private" },
    ])
      expect(deliverySummarySchema.safeParse(value).success).toBe(false);
  });
});
