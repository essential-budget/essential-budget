import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  generateScheduleDueDates as dueDates,
  lastPositionOnOrBefore,
  calculateEventDateRange,
  classifyScheduleTimingChange as classify,
  isPositionAffected,
  analyzeScheduleChange,
  canDeleteScheduleWithoutWarning,
  getChangesForSchedule,
  formatSchedulePattern,
  scheduleTimingSchema,
  scheduleSchema,
  DateUtils,
} from "../src/index.js";
import { monthly, weekly, schedule, id, freeze } from "./fixtures.js";

describe("stable calendar schedules", () => {
  it("retains selected monthly positions, last-day clamping and inclusive bounds", () => {
    expect(dueDates(monthly({ endDate: "2026-02-15" }), "2026-04-01")).toEqual([
      "2026-01-01",
      "2026-01-15",
      "2026-02-01",
      "2026-02-15",
    ]);
    expect(
      dueDates(
        monthly({ startDate: "2024-01-01", monthDays: [32] }),
        "2024-04-30",
      ),
    ).toEqual(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30"]);
    expect(dueDates(monthly({ monthDays: [31, 32] }), "2026-02-28")).toEqual([
      "2026-01-31",
      "2026-01-31",
      "2026-02-28",
      "2026-02-28",
    ]);
    expect(
      dueDates(
        monthly({ startDate: "2026-01-31", monthDays: [1], intervalEvery: 3 }),
        "2026-06-01",
      ),
    ).toEqual(["2026-02-01", "2026-05-01"]);
    expect(dueDates(monthly({ endDate: "2026-12-01" }), "2026-01-15")).toEqual([
      "2026-01-01",
      "2026-01-15",
    ]);
    expect(dueDates(monthly(), "2025-12-31")).toEqual([]);
  });
  it("retains weekly interval anchoring and Sunday numbering", () => {
    expect(
      dueDates(
        weekly({ startDate: "2026-01-05", intervalEvery: 2 }),
        "2026-02-01",
      ),
    ).toEqual(["2026-01-05", "2026-01-09", "2026-01-19", "2026-01-23"]);
    expect(
      dueDates(
        weekly({ startDate: "2026-01-10", weekdays: [2], intervalEvery: 2 }),
        "2026-02-01",
      ),
    ).toEqual(["2026-01-12", "2026-01-26"]);
    expect(
      dueDates(
        weekly({ startDate: "2026-03-01", weekdays: [1] }),
        "2026-03-15",
      ),
    ).toEqual(["2026-03-01", "2026-03-08", "2026-03-15"]);
  });
  it("handles one-time dates and rejects incomplete or ambiguous schedules", () => {
    const once = {
      kind: "one-time",
      oneTimeDate: "2026-01-15",
      endDate: null,
      startingPosition: 4,
    } as const;
    expect(dueDates(once, "2026-01-14")).toEqual([]);
    expect(dueDates(once, "2026-01-15")).toEqual(["2026-01-15"]);
    for (const bad of [
      monthly({ monthDays: [] }),
      monthly({ monthDays: [1, 1] }),
      weekly({ weekdays: [2, 2] }),
      weekly({ weekdays: [] }),
      monthly({ endDate: "2025-12-31" }),
      { ...once, monthDays: [1] },
      { kind: "monthly" },
    ])
      expect(scheduleTimingSchema.safeParse(bad).success).toBe(false);
    expect(scheduleTimingSchema.parse(monthly({ monthDays: [15, 1] }))).toEqual(
      monthly(),
    );
    expect(scheduleTimingSchema.parse(weekly({ weekdays: [6, 2] }))).toEqual(
      weekly(),
    );
    expect(
      scheduleSchema.safeParse(
        schedule({ resolvedPositions: [1], deletedPositions: [1] }),
      ).success,
    ).toBe(false);
    expect(
      scheduleSchema.safeParse(schedule({ resolvedPositions: [1, 1] })).success,
    ).toBe(false);
    expect(scheduleSchema.safeParse(schedule({ amount: -1 })).success).toBe(
      false,
    );
  });
  it("keeps offsets, cutoff inclusion and immutable input", () => {
    const input = freeze(monthly({ startingPosition: 5, monthDays: [15, 1] }));
    expect(lastPositionOnOrBefore(input, "2026-02-01")).toBe(7);
    expect(lastPositionOnOrBefore(input, "2025-12-01")).toBe(4);
    expect(
      lastPositionOnOrBefore(monthly({ endDate: "2026-01-15" }), "2026-03-01"),
    ).toBe(2);
    expect(input.monthDays).toEqual([15, 1]);
    expect(() =>
      lastPositionOnOrBefore(
        monthly({ startingPosition: Number.MAX_SAFE_INTEGER }),
        "2026-01-15",
      ),
    ).toThrow("amount_overflow");
  });
  it("counts long calendar ranges without materializing a projection", () => {
    const timing = monthly({
      startDate: "0001-01-01",
      monthDays: Array.from({ length: 32 }, (_, index) => index + 1),
    });
    expect(lastPositionOnOrBefore(timing, "9999-12-31")).toBe(9999 * 12 * 32);
    expect(classify(timing, { ...timing, endDate: "9999-12-31" })).toEqual({
      kind: "truncate",
      cutoff: "9999-12-31",
      lastKeptPosition: 9999 * 12 * 32,
    });
  });
  it("matches generated cutoffs across partial periods, cadence gaps and both calendar edges", () => {
    const cases = [
      monthly({
        startDate: "2024-01-15",
        monthDays: [1, 15, 31, 32],
        intervalEvery: 3,
        startingPosition: 7,
      }),
      monthly({ startDate: "2024-01-31", monthDays: [1], intervalEvery: 3 }),
      weekly({ startDate: "2026-01-10", weekdays: [2], intervalEvery: 2 }),
      weekly({
        startDate: "0001-01-01",
        weekdays: [1, 2, 7],
        intervalEvery: 3,
      }),
      weekly({ startDate: "9999-12-29", weekdays: [1, 2, 3, 4, 5, 6, 7] }),
      monthly({ startDate: "9999-01-01", intervalEvery: 10000 }),
    ];
    for (const timing of cases) {
      const year = timing.startDate.slice(0, 4);
      for (const cutoff of [
        `${year}-01-01`,
        `${year}-01-10`,
        `${year}-01-31`,
        `${year}-02-01`,
        `${year}-02-28`,
        `${year}-04-01`,
        `${year}-12-31`,
      ]) {
        expect(lastPositionOnOrBefore(timing, cutoff)).toBe(
          timing.startingPosition + dueDates(timing, cutoff).length - 1,
        );
      }
    }
    const once = {
      kind: "one-time",
      oneTimeDate: "2026-01-15",
      startingPosition: 7,
      endDate: null,
    } as const;
    expect(lastPositionOnOrBefore(once, "2026-01-14")).toBe(6);
    expect(lastPositionOnOrBefore(once, "2026-01-15")).toBe(7);
    expect(
      lastPositionOnOrBefore(
        monthly({ startingPosition: Number.MAX_SAFE_INTEGER, monthDays: [1] }),
        "2026-01-01",
      ),
    ).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => lastPositionOnOrBefore(monthly(), "invalid")).toThrow();
  });
  it("bounds accidental huge projections", () => {
    expect(() =>
      dueDates(
        monthly({
          startDate: "2000-01-01",
          monthDays: Array.from({ length: 32 }, (_, index) => index + 1),
        }),
        "2400-01-01",
      ),
    ).toThrow("invalid_schedule");
  }, 30000);
  it("bounds projections at both supported calendar edges before converting dates", () => {
    expect(
      dueDates(
        weekly({ startDate: "0001-01-01", weekdays: [1, 2] }),
        "0001-01-07",
      ),
    ).toEqual(["0001-01-01", "0001-01-07"]);
    expect(
      dueDates(
        monthly({ startDate: "9999-01-01", intervalEvery: 10000 }),
        "9999-12-31",
      ),
    ).toEqual(["9999-01-01", "9999-01-15"]);
    expect(
      dueDates(
        weekly({ startDate: "9999-12-29", weekdays: [1, 2, 3, 4, 5, 6, 7] }),
        "9999-12-31",
      ),
    ).toEqual(["9999-12-29", "9999-12-30", "9999-12-31"]);
  });
  it("uses the next distinct selected day for receipt/date ranges", () => {
    expect(calculateEventDateRange(monthly(), "2026-01-01")).toEqual({
      start: "2026-01-01",
      end: "2026-01-14",
    });
    expect(
      calculateEventDateRange(
        monthly({ monthDays: [31, 32], intervalEvery: 2 }),
        "2024-02-29",
      ),
    ).toEqual({ start: "2024-02-29", end: "2024-04-29" });
    expect(
      calculateEventDateRange(weekly({ intervalEvery: 2 }), "2026-01-05"),
    ).toEqual({ start: "2026-01-05", end: "2026-01-08" });
    expect(
      calculateEventDateRange(weekly({ intervalEvery: 2 }), "2026-01-09"),
    ).toEqual({ start: "2026-01-09", end: "2026-01-18" });
    const once = {
      kind: "one-time",
      oneTimeDate: "2026-01-01",
      startingPosition: 1,
      endDate: null,
    } as const;
    expect(calculateEventDateRange(once, once.oneTimeDate)).toEqual({
      start: "2026-01-01",
      end: "2026-01-01",
    });
    expect(
      calculateEventDateRange(
        { ...once, endDate: "2026-01-10" },
        once.oneTimeDate,
      ),
    ).toEqual({ start: "2026-01-01", end: "2026-01-10" });
  });
  it("keeps generated prefixes stable under seeded horizon changes", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 32 }),
        (intervalEvery, day) => {
          const timing = monthly({ intervalEvery, monthDays: [day] });
          const short = dueDates(timing, "2028-12-31");
          const long = dueDates(timing, "2030-12-31");
          expect(long.filter((date) => date <= "2028-12-31")).toEqual(short);
          for (const [index, date] of long.entries()) {
            expect(lastPositionOnOrBefore(timing, date)).toBe(index + 1);
            expect(
              DateUtils.isBetween(date, timing.startDate, "2030-12-31"),
            ).toBe(true);
          }
        },
      ),
      { seed: 20261017, numRuns: 50 },
    );
  });
});

describe("position-scoped schedule edits", () => {
  it.each([
    [null, null],
    ["2026-05-01", "2026-05-01"],
    ["2026-05-01", "2026-06-01"],
    ["2026-05-01", null],
    ["2026-05-01", "2026-02-01"],
  ] as const)(
    "resets immutable positions when start changes with end %s to %s",
    (oldEnd, newEnd) => {
      for (const make of [monthly, weekly]) {
        for (const [before, after] of [
          [1, 2],
          [4, 2],
        ] as const) {
          const old = freeze(
            make({ startingPosition: before, endDate: oldEnd }),
          );
          const next = freeze(
            make({ startingPosition: after, endDate: newEnd }),
          );
          expect(classify(old, next)).toEqual({ kind: "reset" });
        }
      }
      const once = freeze({
        kind: "one-time",
        oneTimeDate: "2026-01-01",
        startingPosition: 1,
        endDate: oldEnd,
      } as const);
      expect(
        classify(once, { ...once, startingPosition: 2, endDate: newEnd }),
      ).toEqual({ kind: "reset" });
    },
  );
  it("reviews every dependent position when an extended schedule changes its starting position", () => {
    const old = freeze(
      schedule({
        timing: monthly({ endDate: "2026-05-01" }),
        resolvedPositions: [1, 4],
        deletedPositions: [2, 5],
      }),
    );
    const changes = freeze([
      { scheduleId: id(2), position: 1, transactionAmounts: [100] },
      { scheduleId: id(2), position: 4, transactionAmounts: [-200, 300] },
      { scheduleId: id(99), position: 4, transactionAmounts: [999] },
    ]);
    const result = analyzeScheduleChange(
      old,
      monthly({ startingPosition: 2, endDate: "2026-06-01" }),
      changes,
    );
    expect(result).toMatchObject({
      timing: { kind: "reset" },
      affectedResolved: [1, 4],
      affectedDeleted: [2, 5],
      keptResolved: [],
      keptDeleted: [],
      requiresClearing: true,
      transactionCount: 3,
      transactionTotal: 600,
    });
    expect(result.affectedChanges).toEqual(changes.slice(0, 2));
  });
  it("distinguishes cadence resets, extensions and truncation", () => {
    expect(classify(monthly(), monthly({ monthDays: [15, 1] }))).toEqual({
      kind: "unchanged",
    });
    expect(classify(monthly(), weekly())).toEqual({ kind: "reset" });
    expect(classify(weekly(), weekly({ weekdays: [3] }))).toEqual({
      kind: "reset",
    });
    expect(
      classify(
        monthly({ endDate: "2026-05-01" }),
        monthly({ endDate: "2026-06-01" }),
      ),
    ).toEqual({ kind: "unchanged" });
    expect(classify(monthly({ endDate: "2026-05-01" }), monthly())).toEqual({
      kind: "unchanged",
    });
    expect(classify(monthly(), monthly({ endDate: "2026-02-01" }))).toEqual({
      kind: "truncate",
      cutoff: "2026-02-01",
      lastKeptPosition: 3,
    });
    expect(
      classify(
        monthly({ endDate: "2026-05-01" }),
        monthly({ endDate: "2026-02-01" }),
      ),
    ).toEqual({ kind: "truncate", cutoff: "2026-02-01", lastKeptPosition: 3 });
    expect(
      classify(
        monthly(),
        monthly({ startingPosition: 2, endDate: "2026-02-01" }),
      ),
    ).toEqual({ kind: "reset" });
    const once = {
      kind: "one-time",
      oneTimeDate: "2026-01-01",
      endDate: "2026-01-10",
      startingPosition: 1,
    } as const;
    expect(classify(once, { ...once, endDate: "2026-01-05" })).toEqual({
      kind: "reset",
    });
    expect(classify(once, { ...once, oneTimeDate: "2026-01-02" })).toEqual({
      kind: "reset",
    });
  });
  it("clears only affected records and counts safe transaction magnitudes", () => {
    const old = freeze(
      schedule({ resolvedPositions: [1, 4], deletedPositions: [2, 5] }),
    );
    const records = freeze([
      { scheduleId: id(2), position: 1, transactionAmounts: [100] },
      { scheduleId: id(2), position: 4, transactionAmounts: [-200, 300] },
      { scheduleId: id(99), position: 4, transactionAmounts: [999] },
    ]);
    const result = analyzeScheduleChange(
      old,
      monthly({ endDate: "2026-02-01" }),
      records,
    );
    expect(result).toMatchObject({
      affectedResolved: [4],
      affectedDeleted: [5],
      keptResolved: [1],
      keptDeleted: [2],
      transactionCount: 2,
      transactionTotal: 500,
      requiresClearing: true,
    });
    expect(result.affectedChanges).toEqual([records[1]]);
    expect(
      analyzeScheduleChange(old, monthly(), records).requiresClearing,
    ).toBe(false);
    expect(
      analyzeScheduleChange(old, weekly(), records).affectedResolved,
    ).toEqual([1, 4]);
    expect(isPositionAffected({ kind: "unchanged" }, 5)).toBe(false);
    expect(isPositionAffected({ kind: "reset" }, 5)).toBe(true);
    expect(
      isPositionAffected(
        { kind: "truncate", lastKeptPosition: 3, cutoff: "2026-02-01" },
        3,
      ),
    ).toBe(false);
    expect(
      isPositionAffected(
        { kind: "truncate", lastKeptPosition: 3, cutoff: "2026-02-01" },
        4,
      ),
    ).toBe(true);
    expect(canDeleteScheduleWithoutWarning(id(98), records)).toBe(true);
    expect(canDeleteScheduleWithoutWarning(id(2), records)).toBe(false);
    expect(getChangesForSchedule(id(2), records)).toEqual(records.slice(0, 2));
    expect(() =>
      analyzeScheduleChange(old, weekly(), [
        {
          scheduleId: id(2),
          position: 1,
          transactionAmounts: [Number.MAX_SAFE_INTEGER, 1],
        },
      ]),
    ).toThrow("amount_overflow");
  });
  it("supplies complete pattern facts to explicit localization", () => {
    const labels = {
      oneTime: (date: string) => `once:${date}`,
      weekly: (every: number, days: readonly number[]) =>
        `weeks:${every}:${days.join(",")}`,
      monthly: (every: number, days: readonly number[]) =>
        `months:${every}:${days.join(",")}`,
    };
    expect(formatSchedulePattern(monthly(), labels)).toBe("months:1:1,15");
    expect(formatSchedulePattern(weekly(), labels)).toBe("weeks:1:2,6");
    expect(
      formatSchedulePattern(
        {
          kind: "one-time",
          oneTimeDate: "2026-01-01",
          endDate: null,
          startingPosition: 1,
        },
        labels,
      ),
    ).toBe("once:2026-01-01");
  });
});
