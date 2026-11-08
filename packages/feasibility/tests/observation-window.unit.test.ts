import { describe, expect, it } from "vitest";
import {
  assessObservation,
  maximumActivityGapMs,
  observationDurationMs,
} from "../src/observation-window.js";

const start = Date.UTC(2026, 9, 16);
const activity = Array.from(
  { length: 40 },
  (_, index) => start + index * 21_600_000,
);
const completed = {
  startedMs: start,
  observedMs: start + observationDurationMs,
  contaminated: false,
  paused: false,
  healthy: true,
  activityMs: activity,
};

describe("ten-day observations", () => {
  it("does not accept a successful short probe or a window one millisecond short", () => {
    expect(
      assessObservation({
        ...completed,
        observedMs: start + 1,
        activityMs: [start],
      }),
    ).toBe("pending");
    expect(
      assessObservation({ ...completed, observedMs: completed.observedMs - 1 }),
    ).toBe("pending");
  });
  it("accepts a complete observed window without mutating its receipts", () => {
    const input = structuredClone(completed);
    input.activityMs.reverse();
    input.activityMs.push(start);
    const before = structuredClone(input);
    expect(assessObservation(input)).toBe("observed-active");
    expect(input).toEqual(before);
  });
  it("ignores late activity when evaluating the original window", () => {
    expect(
      assessObservation({
        ...completed,
        observedMs: completed.observedMs + 1,
        activityMs: [...activity, completed.observedMs + 1],
      }),
    ).toBe("observed-active");
  });
  it("retains contamination and pauses even for unfinished windows", () => {
    expect(
      assessObservation({ ...completed, contaminated: true, paused: true }),
    ).toBe("invalid");
    expect(assessObservation({ ...completed, paused: true })).toBe("paused");
    expect(
      assessObservation({
        ...completed,
        paused: true,
        observedMs: start,
        activityMs: [],
      }),
    ).toBe("paused");
  });

  it("does not accept an unhealthy or unclassified final state", () => {
    expect(assessObservation({ ...completed, healthy: false })).toBe(
      "inconclusive",
    );
  });
  it("refuses missing beginning, middle, and final activity evidence", () => {
    for (const activityMs of [
      [],
      activity.slice(2),
      activity.slice(0, -2),
      activity.filter((_, index) => index !== 20),
    ]) {
      expect(assessObservation({ ...completed, activityMs })).toBe(
        "inconclusive",
      );
    }
  });
  it("accepts the eight-hour bound and rejects a larger gap", () => {
    const activityMs = Array.from(
      { length: 30 },
      (_, index) => start + index * maximumActivityGapMs,
    );
    expect(assessObservation({ ...completed, activityMs })).toBe(
      "observed-active",
    );
    activityMs[1]! += 1;
    expect(assessObservation({ ...completed, activityMs })).toBe(
      "inconclusive",
    );
  });
  it("rejects invalid timestamps and impossible clock sequences", () => {
    expect(() =>
      assessObservation({ ...completed, observedMs: start - 1 }),
    ).toThrow("clock");
    for (const time of [start - 1, completed.observedMs + 1]) {
      expect(() =>
        assessObservation({ ...completed, activityMs: [time] }),
      ).toThrow("outside");
    }
    for (const time of [NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() =>
        assessObservation({ ...completed, startedMs: time }),
      ).toThrow();
    }
    expect(() => assessObservation(null)).toThrow();
  });
});
