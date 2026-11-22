import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  generateScheduleDueDates,
  scheduleDueDateAtPosition,
  schedulePositionsOnDate,
  type ScheduleTiming,
} from "../src/schedules.js";
import { monthly, weekly, freeze } from "./fixtures.js";

describe("bounded exact schedule positions", () => {
  it.each([
    monthly({
      startDate: "2024-01-15",
      monthDays: [1, 15, 31, 32],
      intervalEvery: 3,
      startingPosition: 7,
    }),
    monthly({ startDate: "2024-01-31", monthDays: [1], intervalEvery: 3 }),
    weekly({ startDate: "2026-01-10", weekdays: [2], intervalEvery: 2 }),
    weekly({ startDate: "2026-01-05", weekdays: [2, 6], intervalEvery: 2 }),
    weekly({ startDate: "0001-01-01", weekdays: [1, 2, 7], intervalEvery: 3 }),
    weekly({ startDate: "9999-12-29", weekdays: [1, 2, 3, 4, 5, 6, 7] }),
    monthly({ startDate: "9999-01-01", intervalEvery: 10000 }),
    monthly({
      startDate: "2024-01-01",
      endDate: "2024-03-01",
      monthDays: [31, 32],
    }),
    {
      kind: "one-time",
      oneTimeDate: "2026-01-15",
      endDate: null,
      startingPosition: 7,
    },
  ] satisfies ScheduleTiming[])(
    "matches retained generation for %j",
    (timing) => {
      const start =
        timing.kind === "one-time" ? timing.oneTimeDate : timing.startDate;
      const dates = generateScheduleDueDates(
        freeze(timing),
        `${start.slice(0, 4)}-12-31`,
      );
      for (const [index, day] of dates.entries()) {
        expect(
          scheduleDueDateAtPosition(timing, timing.startingPosition + index),
        ).toBe(day);
        expect(schedulePositionsOnDate(timing, day)).toEqual(
          dates.flatMap((other, i) =>
            other === day ? [timing.startingPosition + i] : [],
          ),
        );
      }
    },
  );
  it("preserves clamped duplicate ordinals and inclusive end bounds", () => {
    const timing = monthly({
      startDate: "2024-02-01",
      monthDays: [29, 30, 31, 32],
      endDate: "2024-02-29",
      startingPosition: 5,
    });
    expect(schedulePositionsOnDate(timing, "2024-02-29")).toEqual([5, 6, 7, 8]);
    expect(scheduleDueDateAtPosition(timing, 4)).toBeNull();
    expect(scheduleDueDateAtPosition(timing, 8)).toBe("2024-02-29");
    expect(scheduleDueDateAtPosition(timing, 9)).toBeNull();
    expect(schedulePositionsOnDate(timing, "2024-03-31")).toEqual([]);
  });
  it("handles one-time and empty first or final periods", () => {
    const once = {
      kind: "one-time",
      oneTimeDate: "2026-01-15",
      endDate: null,
      startingPosition: 7,
    } as const;
    expect(scheduleDueDateAtPosition(once, 6)).toBeNull();
    expect(scheduleDueDateAtPosition(once, 8)).toBeNull();
    expect(schedulePositionsOnDate(once, "2026-01-14")).toEqual([]);
    expect(schedulePositionsOnDate(once, "2026-01-16")).toEqual([]);
    expect(
      scheduleDueDateAtPosition(
        monthly({
          startDate: "2026-01-31",
          endDate: "2026-01-31",
          monthDays: [1],
        }),
        1,
      ),
    ).toBeNull();
    expect(schedulePositionsOnDate(monthly(), "0001-01-01")).toEqual([]);
  });
  it("looks up calendar extremes without materializing earlier positions or overflowing offset math", () => {
    const dense = monthly({
      startDate: "0001-01-01",
      monthDays: Array.from({ length: 32 }, (_, i) => i + 1),
    });
    expect(scheduleDueDateAtPosition(dense, 9999 * 12 * 32)).toBe("9999-12-31");
    expect(schedulePositionsOnDate(dense, "9999-12-31")).toEqual([
      9999 * 12 * 32 - 1,
      9999 * 12 * 32,
    ]);
    expect(
      scheduleDueDateAtPosition(dense, Number.MAX_SAFE_INTEGER),
    ).toBeNull();
    const high = monthly({
      startingPosition: Number.MAX_SAFE_INTEGER,
      monthDays: [1],
    });
    expect(scheduleDueDateAtPosition(high, Number.MAX_SAFE_INTEGER)).toBe(
      "2026-01-01",
    );
    expect(schedulePositionsOnDate(high, "2026-01-01")).toEqual([
      Number.MAX_SAFE_INTEGER,
    ]);
    expect(schedulePositionsOnDate(high, "2026-01-02")).toEqual([]);
    expect(() => schedulePositionsOnDate(high, "2026-02-01")).toThrow(
      "amount_overflow",
    );
  });
  it("rejects malformed dates, unsafe ordinals and invalid timing", () => {
    expect(() => scheduleDueDateAtPosition(monthly(), 0)).toThrow();
    expect(() =>
      scheduleDueDateAtPosition(monthly(), Number.MAX_SAFE_INTEGER + 1),
    ).toThrow();
    expect(() =>
      scheduleDueDateAtPosition(monthly({ monthDays: [] }), 1),
    ).toThrow();
    expect(() => schedulePositionsOnDate(monthly(), "0000-01-01")).toThrow();
    expect(() => schedulePositionsOnDate(monthly(), "2026-02-29")).toThrow();
  });
  it("agrees with independent materialized weekly and monthly generation across randomized partial periods", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: 1, max: 7 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 32 }), {
          minLength: 1,
          maxLength: 12,
        }),
        (isWeekly, startDay, intervalEvery, selections) => {
          const startDate = `2024-01-${String(startDay).padStart(2, "0")}`;
          const timing = isWeekly
            ? weekly({
                startDate,
                intervalEvery,
                weekdays: [...new Set(selections.map((n) => (n % 7) + 1))],
                startingPosition: 30,
              })
            : monthly({
                startDate,
                intervalEvery,
                monthDays: selections,
                startingPosition: 30,
              });
          const dates = generateScheduleDueDates(timing, "2024-12-31");
          for (const [index, day] of dates.entries()) {
            expect(scheduleDueDateAtPosition(timing, index + 30)).toBe(day);
            expect(schedulePositionsOnDate(timing, day)).toContain(index + 30);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
