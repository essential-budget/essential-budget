import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  getReportPeriodRange,
  type ReportPeriodInput,
} from "../src/report-periods.js";
import { addTime, getDaysDifference } from "../src/dates.js";
import { freeze } from "./fixtures.js";

const input = (patch: Partial<ReportPeriodInput> = {}): ReportPeriodInput => ({
  period: "payperiod",
  baseDate: "2026-01-16",
  offset: 0,
  incomeDates: ["2026-01-01", "2026-01-15"],
  earliestEventDate: null,
  ...patch,
});

describe("report period ranges", () => {
  it.each([
    ["daily", 0, "2024-02-29", "2024-02-29"],
    ["daily", 1, "2024-03-01", "2024-03-01"],
    ["weekly", 0, "2024-02-25", "2024-03-02"],
    ["weekly", -1, "2024-02-18", "2024-02-24"],
    ["monthly", 0, "2024-02-01", "2024-02-29"],
    ["monthly", 1, "2024-03-01", "2024-03-31"],
    ["quarterly", -1, "2023-10-01", "2023-12-31"],
    ["quarterly", 1, "2024-04-01", "2024-06-30"],
    ["yearly", 0, "2024-01-01", "2024-12-31"],
    ["yearly", 1, "2025-01-01", "2025-12-31"],
  ] as const)(
    "uses calendar boundaries for %s offset %i",
    (period, offset, start, end) => {
      expect(
        getReportPeriodRange(
          freeze(input({ period, offset, baseDate: "2024-02-29" })),
        ),
      ).toEqual({ start, end });
    },
  );
  it.each([-2, -1, 0, 1, 2])(
    "uses exact rolling thirty-day no-income intervals at offset %i",
    (offset) => {
      const result = getReportPeriodRange(
        input({ incomeDates: [], baseDate: "2024-02-29", offset }),
      );
      expect(result.start).toBe(addTime("2024-02-29", offset * 30, "day"));
      expect(getDaysDifference(result.end, result.start)).toBe(29);
    },
  );
  it("deduplicates and sorts income dates without mutating input", () => {
    const data = input({
      incomeDates: ["2026-01-15", "2026-01-01", "2026-01-15"],
      baseDate: "2026-01-05",
    });
    expect(getReportPeriodRange(freeze(data))).toEqual({
      start: "2026-01-01",
      end: "2026-01-14",
    });
    expect(data.incomeDates).toEqual([
      "2026-01-15",
      "2026-01-01",
      "2026-01-15",
    ]);
  });
  it("advances beyond the final income without repeating or overlapping a period", () => {
    expect(
      [0, 1, 2].map((offset) => getReportPeriodRange(input({ offset }))),
    ).toEqual([
      { start: "2026-01-15", end: "2026-01-28" },
      { start: "2026-01-29", end: "2026-02-11" },
      { start: "2026-02-12", end: "2026-02-25" },
    ]);
    expect(getReportPeriodRange(input({ baseDate: "2026-02-20" }))).toEqual({
      start: "2026-02-12",
      end: "2026-02-25",
    });
  });
  it("uses the rounded average of irregular income gaps only after the final date", () => {
    const incomeDates = ["2026-01-01", "2026-01-11", "2026-01-22"];
    expect(
      getReportPeriodRange(input({ incomeDates, baseDate: "2026-01-11" })),
    ).toEqual({ start: "2026-01-11", end: "2026-01-21" });
    expect(
      getReportPeriodRange(
        input({ incomeDates, baseDate: "2026-01-22", offset: 1 }),
      ),
    ).toEqual({ start: "2026-02-02", end: "2026-02-12" });
  });
  it("keeps a thirty-day single-income cadence before and after its first period", () => {
    const incomeDates = ["2026-02-12"];
    const expected = { start: "2026-02-12", end: "2026-03-13" };
    expect(
      getReportPeriodRange(input({ incomeDates, baseDate: "2026-02-15" })),
    ).toEqual(expected);
    expect(
      getReportPeriodRange(
        input({ incomeDates, baseDate: "2026-02-01", offset: 1 }),
      ),
    ).toEqual(expected);
    expect(
      getReportPeriodRange(
        input({ incomeDates, baseDate: "2026-02-15", offset: 1 }),
      ),
    ).toEqual({ start: "2026-03-14", end: "2026-04-12" });
  });
  it("includes earlier data before the first income and clamps backward offsets to that interval", () => {
    const data = input({
      incomeDates: ["2026-02-01", "2026-02-15"],
      baseDate: "2026-01-20",
      earliestEventDate: "2025-12-10",
    });
    for (const offset of [-100, -1, 0])
      expect(getReportPeriodRange({ ...data, offset })).toEqual({
        start: "2025-12-10",
        end: "2026-01-31",
      });
    expect(getReportPeriodRange({ ...data, offset: 1 })).toEqual({
      start: "2026-02-01",
      end: "2026-02-14",
    });
  });
  it("starts an empty synthetic period at the explicit base date", () => {
    const data = input({ baseDate: "2025-12-20" });
    expect(getReportPeriodRange(data)).toEqual({
      start: "2025-12-20",
      end: "2025-12-31",
    });
    expect(
      getReportPeriodRange({ ...data, earliestEventDate: "2025-12-25" }),
    ).toEqual({ start: "2025-12-20", end: "2025-12-31" });
  });
  it("does not use wall time or reverse the range when stepping backward without earlier events", () => {
    expect(getReportPeriodRange(input({ offset: -2 }))).toEqual({
      start: "2025-12-18",
      end: "2025-12-31",
    });
    expect(
      getReportPeriodRange(
        input({ offset: -2, earliestEventDate: "2025-12-01" }),
      ),
    ).toEqual({ start: "2025-12-01", end: "2025-12-31" });
  });
  it("keeps randomized income intervals contiguous and the current interval around the explicit base date", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 180 }), {
          minLength: 1,
          maxLength: 12,
        }),
        fc.integer({ min: -30, max: 400 }),
        (days, baseOffset) => {
          const incomeDates = days.map((day) =>
            addTime("2024-01-01", day, "day"),
          );
          const first = [...incomeDates].sort()[0]!;
          let previous = getReportPeriodRange(
            input({ incomeDates, baseDate: first }),
          );
          for (let offset = 1; offset < incomeDates.length + 4; offset += 1) {
            const next = getReportPeriodRange(
              input({ incomeDates, baseDate: first, offset }),
            );
            expect(next.start).toBe(addTime(previous.end, 1, "day"));
            expect(next.end >= next.start).toBe(true);
            previous = next;
          }
          const baseDate = addTime("2024-01-01", baseOffset, "day");
          const current = getReportPeriodRange(
            input({ incomeDates, baseDate }),
          );
          expect(current.start <= baseDate && current.end >= baseDate).toBe(
            true,
          );
        },
      ),
      { numRuns: 100, seed: 20261109 },
    );
  });
  it("rejects unsupported input, calendar overflow and unsafe offset arithmetic", () => {
    for (const value of [
      null,
      { ...input(), extra: true },
      { ...input(), period: "unsupported" },
      input({ offset: Infinity }),
      input({ baseDate: "2026-02-29" }),
      input({ offset: 0.5 }),
      input({ incomeDates: ["invalid"] }),
      input({ period: "quarterly", offset: Number.MAX_SAFE_INTEGER }),
      input({ offset: Number.MAX_SAFE_INTEGER }),
      input({ incomeDates: [], offset: Number.MAX_SAFE_INTEGER }),
      input({ period: "yearly", baseDate: "9999-01-01", offset: 1 }),
    ])
      expect(() => getReportPeriodRange(value)).toThrow();
    expect(
      getReportPeriodRange(input({ period: "daily", baseDate: "0001-01-01" })),
    ).toEqual({ start: "0001-01-01", end: "0001-01-01" });
    expect(
      getReportPeriodRange(input({ period: "daily", baseDate: "9999-12-31" })),
    ).toEqual({ start: "9999-12-31", end: "9999-12-31" });
  });
});
