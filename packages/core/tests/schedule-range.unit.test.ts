import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  generateScheduleDueDates,
  scheduleDueDateAtPosition,
  schedulePositionsInRange,
  schedulePositionsOnDate,
  type ScheduleTiming,
} from "../src/schedules.js";
import { monthly, weekly, freeze } from "./fixtures.js";

const once = {
  kind: "one-time",
  oneTimeDate: "2026-02-15",
  endDate: null,
  startingPosition: 7,
} as const;

describe("bounded date-range schedule selection", () => {
  it.each([
    ["2026-02-15", "2026-02-15", [7]],
    ["2026-02-01", "2026-02-15", [7]],
    ["2026-02-15", "2026-02-28", [7]],
    ["2026-02-01", "2026-02-14", []],
    ["2026-02-16", "2026-02-28", []],
  ] as const)(
    "selects one-time endpoints %s through %s",
    (start, end, expected) => {
      expect(schedulePositionsInRange(freeze(once), { start, end })).toEqual(
        expected,
      );
    },
  );

  it("preserves duplicate clamped selections and original shifted ordinals", () => {
    const schedule = monthly({
      startDate: "2024-01-30",
      endDate: "2024-03-30",
      monthDays: [1, 29, 30, 31, 32],
      startingPosition: 40,
    });
    const positions = schedulePositionsInRange(schedule, {
      start: "2024-02-29",
      end: "2024-03-30",
    });
    expect(positions).toEqual([44, 45, 46, 47, 48, 49, 50]);
    expect(
      positions.map((position) =>
        scheduleDueDateAtPosition(schedule, position),
      ),
    ).toEqual([
      "2024-02-29",
      "2024-02-29",
      "2024-02-29",
      "2024-02-29",
      "2024-03-01",
      "2024-03-29",
      "2024-03-30",
    ]);
  });

  it.each([
    once,
    monthly({ startDate: "2024-01-31", monthDays: [1], intervalEvery: 3 }),
    monthly({
      startDate: "2024-01-15",
      monthDays: [1, 15, 31, 32],
      intervalEvery: 3,
    }),
    weekly({ startDate: "2026-01-10", weekdays: [2], intervalEvery: 2 }),
    weekly({ startDate: "2026-01-05", weekdays: [2, 6], intervalEvery: 2 }),
    weekly({ startDate: "0001-01-01", weekdays: [1, 2, 7], intervalEvery: 3 }),
    weekly({ startDate: "9999-12-29", weekdays: [1, 2, 3, 4, 5, 6, 7] }),
  ] satisfies ScheduleTiming[])(
    "matches independently generated endpoints for %j",
    (timing) => {
      const start =
        timing.kind === "one-time" ? timing.oneTimeDate : timing.startDate;
      const end = `${start.slice(0, 4)}-12-31`;
      const dates = generateScheduleDueDates(timing, end);
      for (let index = 0; index < dates.length; index += 3) {
        const from = dates[index]!;
        expect(
          schedulePositionsInRange(freeze(timing), { start: from, end }),
        ).toEqual(
          dates.flatMap((date, ordinal) =>
            date >= from ? [timing.startingPosition + ordinal] : [],
          ),
        );
      }
    },
  );

  it("selects narrow extremes without allocating every earlier date", () => {
    const dense = monthly({
      startDate: "0001-01-01",
      monthDays: Array.from({ length: 32 }, (_, index) => index + 1),
    });
    expect(
      schedulePositionsInRange(dense, {
        start: "0001-01-01",
        end: "0001-01-02",
      }),
    ).toEqual([1, 2]);
    expect(
      schedulePositionsInRange(dense, {
        start: "9999-12-30",
        end: "9999-12-31",
      }),
    ).toEqual([9999 * 12 * 32 - 2, 9999 * 12 * 32 - 1, 9999 * 12 * 32]);
    expect(schedulePositionsOnDate(dense, "9999-12-31")).toEqual([
      9999 * 12 * 32 - 1,
      9999 * 12 * 32,
    ]);
  });

  it("preserves the existing operational materialization bound for selected results", () => {
    const dense = monthly({
      startDate: "0001-01-01",
      monthDays: Array.from({ length: 32 }, (_, index) => index + 1),
    });
    const selected = schedulePositionsInRange(dense, {
      start: "0001-01-01",
      end: "0261-05-31",
    });
    expect(selected).toHaveLength(100000);
    expect(selected[0]).toBe(1);
    expect(selected.at(-1)).toBe(100000);
    expect(() =>
      schedulePositionsInRange(dense, {
        start: "0001-01-01",
        end: "0261-06-01",
      }),
    ).toThrow("invalid_schedule");
  });

  it("checks unsafe ordinals without rejecting an empty range after the final valid occurrence", () => {
    const high = monthly({
      startingPosition: Number.MAX_SAFE_INTEGER,
      monthDays: [1],
    });
    expect(
      schedulePositionsInRange(high, {
        start: "2026-01-01",
        end: "2026-01-31",
      }),
    ).toEqual([Number.MAX_SAFE_INTEGER]);
    expect(
      schedulePositionsInRange(high, {
        start: "2026-01-02",
        end: "2026-01-31",
      }),
    ).toEqual([]);
    expect(() =>
      schedulePositionsInRange(high, {
        start: "2026-01-01",
        end: "2026-02-01",
      }),
    ).toThrow("amount_overflow");
  });

  it("rejects malformed dates, reversed ranges, unknown fields and malformed timing", () => {
    for (const range of [
      null,
      { start: "0000-01-01", end: "2026-01-01" },
      { start: "2026-02-29", end: "2026-03-01" },
      { start: "2026-03-01", end: "2026-02-28" },
      { start: "2026-01-01", end: "2026-02-01", extra: true },
    ])
      expect(() => schedulePositionsInRange(monthly(), range)).toThrow();
    expect(() =>
      schedulePositionsInRange(monthly({ monthDays: [] }), {
        start: "2026-01-01",
        end: "2026-02-01",
      }),
    ).toThrow();
  });

  it("agrees with materialized generation across randomized partial periods and range boundaries", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: 1, max: 7 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 32 }), {
          minLength: 1,
          maxLength: 12,
        }),
        fc.integer({ min: 1, max: 10 }),
        (isWeekly, startDay, intervalEvery, selections, startMonth) => {
          const startDate = `2024-01-${String(startDay).padStart(2, "0")}`;
          const timing = isWeekly
            ? weekly({
                startDate,
                intervalEvery,
                weekdays: [...new Set(selections.map((day) => (day % 7) + 1))],
                startingPosition: 30,
              })
            : monthly({
                startDate,
                intervalEvery,
                monthDays: selections,
                startingPosition: 30,
              });
          const start = `2024-${String(startMonth).padStart(2, "0")}-15`;
          const end = `2024-${String(startMonth + 2).padStart(2, "0")}-28`;
          const dates = generateScheduleDueDates(timing, end);
          expect(schedulePositionsInRange(timing, { start, end })).toEqual(
            dates.flatMap((date, index) => (date >= start ? [index + 30] : [])),
          );
        },
      ),
      { numRuns: 100, seed: 20261109 },
    );
  });
});
