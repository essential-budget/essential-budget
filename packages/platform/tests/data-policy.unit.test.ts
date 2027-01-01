import { describe, expect, it } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  dataTimeout,
  dataRequestTimeout,
  matchesDataReceipt,
  matchesJobResponse,
  hasDataSlots,
  nextDataSlotCount,
} from "../src/data-policy.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
describe("shared data request policies", () => {
  it("admits reads that start together only when all of them fit", () => {
    expect(hasDataSlots(0, 4)).toBe(true);
    expect(hasDataSlots(1, 3)).toBe(true);
    expect(hasDataSlots(2, 3)).toBe(false);
    expect(hasDataSlots(4, 1)).toBe(false);
  });
  it("bounds concurrent calls and refuses invalid counters", () => {
    for (const value of [0, 1, 2, 3])
      expect(nextDataSlotCount(value)).toBe(value + 1);
    for (const value of [4, 5, Number.MAX_SAFE_INTEGER])
      expect(() => nextDataSlotCount(value)).toThrow(
        expect.objectContaining(platformError("retry_later")),
      );
    for (const value of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => nextDataSlotCount(value)).toThrow(
        expect.objectContaining(platformError("invalid_input")),
      );
  });
  it("defaults only an omitted deadline and rejects invalid or unbounded values", () => {
    expect(dataTimeout(undefined)).toBe(10000);
    for (const value of [1, 1000, 30000])
      expect(dataTimeout(value)).toBe(value);
    for (const value of [null, 0, -1, 1.5, 30001, NaN, Infinity, "1000"])
      expect(() => dataTimeout(value)).toThrow(
        expect.objectContaining(platformError("invalid_input")),
      );
  });
  it("exempts only local bootstrap from the validated ordinary deadline", () => {
    expect(dataRequestTimeout("local", "bootstrap", 1)).toBeUndefined();
    expect(dataRequestTimeout("hosted", "bootstrap", 10000)).toBe(10000);
    for (const mode of ["local", "hosted"] as const)
      for (const operation of [
        "budget.mutate",
        "account.mutate",
        "category.mutate",
        "flow.mutate",
        "transaction.mutate",
        "occurrence.mutate",
        "occurrence-save.mutate",
        "occurrence-move.mutate",
        "resolution.mutate",
      ] as const)
        expect(dataRequestTimeout(mode, operation, 30000)).toBe(30000);
  });
  it("requires a valid exact request correlation after full result validation", () => {
    expect(matchesDataReceipt({ requestId: id, entities: [] }, id)).toBe(true);
    for (const value of [
      null,
      {},
      { requestId: "invalid" },
      { requestId: other },
    ])
      expect(matchesDataReceipt(value, id)).toBe(false);
  });
});

it("correlates read and cancellation results to the exact requested job", () => {
  for (const operation of ["job.read", "job.mutate"] as const) {
    const result = operation === "job.read" ? { id } : { job: { id } };
    expect(matchesJobResponse(operation, { jobId: id }, result)).toBe(true);
    expect(matchesJobResponse(operation, { jobId: other }, result)).toBe(false);
    expect(matchesJobResponse(operation, { jobId: "invalid" }, result)).toBe(
      false,
    );
    expect(matchesJobResponse(operation, { jobId: id }, {})).toBe(false);
  }
});
