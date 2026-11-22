import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  DateUtils as D,
  dateOnlySchema,
  dateRangeSchema,
  instantSchema,
  timeUnitSchema,
  periodSchema,
} from "../src/index.js";

describe("date-only and instant boundaries", () => {
  it("rejects impossible dates, ambiguous instants and reversed ranges", () => {
    for (const value of [
      "2025-02-29",
      "2024-02-30",
      "2026-2-01",
      "0000-01-01",
      "2026-01-01T00:00:00Z",
    ])
      expect(dateOnlySchema.safeParse(value).success).toBe(false);
    expect(dateOnlySchema.parse("2024-02-29")).toBe("2024-02-29");
    for (const value of [
      "2026-01-01",
      "2026-01-01T12:00:00",
      "2026-01-01T12:00:00Z",
      "0000-01-01T00:00:00.000Z",
    ])
      expect(instantSchema.safeParse(value).success).toBe(false);
    expect(
      dateRangeSchema.safeParse({ start: "2026-02-01", end: "2026-01-01" })
        .success,
    ).toBe(false);
    expect(timeUnitSchema.safeParse("fortnight").success).toBe(false);
    expect(periodSchema.safeParse("fortnight").success).toBe(false);
  });
  it("round-trips explicit UTC instants and a distinct legacy noon boundary", () => {
    expect(D.toISO(D.fromISO("2026-01-01T23:10:11.123Z"))).toBe(
      "2026-01-01T23:10:11.123Z",
    );
    expect(D.dateOnlyToNoonUtc("2024-02-29").toISOString()).toBe(
      "2024-02-29T12:00:00.000Z",
    );
    expect(
      D.instantToDateOnly("2026-01-01T01:00:00.000Z", "America/Denver"),
    ).toBe("2025-12-31");
  });
  it.each([
    ["2026-03-07", "America/New_York", "2026-03-07T17:00:00.000Z"],
    ["2026-03-08", "America/New_York", "2026-03-08T16:00:00.000Z"],
    ["2026-11-01", "America/New_York", "2026-11-01T17:00:00.000Z"],
    ["2026-01-01", "Pacific/Kiritimati", "2025-12-31T22:00:00.000Z"],
    ["2026-01-01", "Etc/GMT+12", "2026-01-02T00:00:00.000Z"],
    ["0001-01-01", "UTC", "0001-01-01T12:00:00.000Z"],
  ])("converts %s to actual noon in %s", (day, zone, instant) => {
    const result = D.toDateAtNoon(day, zone);
    expect(result.toISOString()).toBe(instant);
    expect(D.toDateOnlyString(result, zone)).toBe(day);
  });
  it("rejects a skipped civil day and missing or invalid timezone", () => {
    expect(() => D.toDateAtNoon("2011-12-30", "Pacific/Apia")).toThrow(
      "invalid_date",
    );
    expect(() => D.getStartOfDaySeconds("2011-12-30", "Pacific/Apia")).toThrow(
      "invalid_date",
    );
    expect(() => D.toDateAtNoon("2026-01-01", "")).toThrow();
    expect(() => D.toDateAtNoon("2026-01-01", "Invalid/Zone")).toThrow();
    expect(() => D.toDateOnlyString(new Date(NaN), "UTC")).toThrow();
  });
  it("keeps date arithmetic calendar-based across leap years, DST and month ends", () => {
    expect(D.addTime("2024-01-31", 1, "month")).toBe("2024-02-29");
    expect(D.addTime("2024-02-29", 1, "year")).toBe("2025-02-28");
    expect(D.addTime("2026-03-08", -1, "week")).toBe("2026-03-01");
    expect(D.addTime("2026-03-08", 1, "day")).toBe("2026-03-09");
    expect(D.getDaysDifference("2026-03-09", "2026-03-07")).toBe(2);
    expect(D.addInstantHours("2026-03-08T06:30:00.000Z", 1)).toBe(
      "2026-03-08T07:30:00.000Z",
    );
    expect(() => D.addTime("9999-12-31", 1, "day")).toThrow();
    expect(() => D.addTime("2026-01-01", 10000000, "year")).toThrow(
      "invalid_date",
    );
    expect(() => D.addTime("2026-01-01", 1.5, "day")).toThrow();
  });
  it.each([
    ["day", "2024-02-29", "2024-02-29"],
    ["week", "2024-02-25", "2024-03-02"],
    ["month", "2024-02-01", "2024-02-29"],
    ["quarter", "2024-01-01", "2024-03-31"],
    ["year", "2024-01-01", "2024-12-31"],
  ] as const)("provides %s date-only bounds", (period, start, end) =>
    expect(D.getDateRange("2024-02-29", period)).toEqual({ start, end }),
  );
  it("compares, clamps and bounds days", () => {
    expect(D.compare(null, null)).toBe(0);
    expect(D.compare(null, "2026-01-01")).toBe(-1);
    expect(D.compare("2026-01-01", null)).toBe(1);
    expect(D.compare("2026-01-01", "2026-01-01")).toBe(0);
    expect(D.compare("2026-01-01", "2026-01-02")).toBe(-1);
    expect(D.compare("2026-01-02", "2026-01-01")).toBe(1);
    for (const inclusive of [true, false]) {
      expect(
        D.isBetween("2026-01-02", "2026-01-01", "2026-01-03", inclusive),
      ).toBe(true);
      expect(
        D.isBetween("2025-12-31", "2026-01-01", "2026-01-03", inclusive),
      ).toBe(false);
      expect(
        D.isBetween("2026-01-04", "2026-01-01", "2026-01-03", inclusive),
      ).toBe(false);
      expect(
        D.isBetween("2026-01-01", "2026-01-01", "2026-01-03", inclusive),
      ).toBe(inclusive);
    }
    expect(D.isBetween("2026-01-01", "2026-01-01", "2026-01-03")).toBe(true);
    expect(D.getLastDayOfMonth("2024-02-01")).toBe("2024-02-29");
    expect(D.getLastDayOfMonthNumber("2025-02-01")).toBe(28);
    expect(D.isLastDayOfMonth("2024-02-29")).toBe(true);
    expect(D.isLastDayOfMonth("2024-02-28")).toBe(false);
    expect(D.setDayOfMonth("2024-02-01", 32)).toBe("2024-02-29");
    expect(D.setDayOfMonth("2024-02-01", 15)).toBe("2024-02-15");
    expect(D.isLastDayIndicator(32)).toBe(true);
    expect(D.isLastDayIndicator(31)).toBe(false);
    expect(() => D.setDayOfMonth("2024-02-01", 0)).toThrow();
    expect(D.getStartOfDaySeconds("2026-03-08", "America/New_York")).toBe(
      Date.parse("2026-03-08T05:00:00Z") / 1000,
    );
  });
  it("parses only the explicitly selected date convention", () => {
    expect(D.parseUserInput("03/04/2026", "dd/MM/yyyy")).toBe("2026-04-03");
    expect(D.parseUserInput("03/04/2026", "MM/dd/yyyy")).toBe("2026-03-04");
    expect(D.parseUserInput("2024-02-29", "yyyy-MM-dd")).toBe("2024-02-29");
    expect(() => D.parseUserInput("2025-02-29", "yyyy-MM-dd")).toThrow(
      "invalid_date",
    );
    expect(() => D.parseUserInput("3/4/2026", "dd/MM/yyyy")).toThrow(
      "invalid_date",
    );
  });
  it("formats with explicit locale and caller-supplied fallback/labels", () => {
    const range = { start: "2026-01-01", end: "2026-01-05" };
    expect(D.formatDate(range.start, "en-US")).toBe("Jan 1, 2026");
    expect(D.formatDate(range.start, "es-ES", "long")).toContain("enero");
    expect(D.formatDateSafe(null, "Unknown", "en-US")).toBe("Unknown");
    expect(D.formatDateSafe(range.start, "Unknown", "en-US")).toBe(
      "Jan 1, 2026",
    );
    expect(
      D.formatDateTime("2026-01-01T17:00:00.000Z", "en-US", "America/New_York"),
    ).toContain("12:00");
    expect(D.formatDateSafe(range.start, "Unknown", "en-US", "long")).toBe(
      "January 1, 2026",
    );
    expect(D.formatDateSafe(null, "Unknown", "es-ES", "short")).toBe("Unknown");
    expect(
      D.formatDateTime(
        "2026-01-01T01:00:00.000Z",
        "en-US",
        "America/Los_Angeles",
        "long",
      ),
    ).toContain("December 31, 2025");
    expect(
      D.formatDateTime("2026-01-01T01:00:00.000Z", "es-ES", "UTC", "short"),
    ).toContain("1/1/26");
    expect(D.formatDateRange(range, "en-US")).toBe("Jan 1, 2026 - Jan 5, 2026");
    expect(D.formatDateRange(range, "en-US", "short")).toBe("1/1/26 - 1/5/26");
    expect(D.formatCompactDateRange(range, "en-US")).toContain("Jan");
    expect(D.formatCompactDateRange(range, "es-ES", "long")).toContain("enero");
    expect(D.formatDateForSearch(null, "en-US")).toBe("");
    expect(D.formatDateForSearch(range.start, "es-ES")).toContain("enero");
    expect(
      D.getGroupHeaderTitle(
        "2026-01-22",
        "month",
        "en-US",
        (period, date) => `${period}: ${date}`,
      ),
    ).toBe("month: Jan 1, 2026");
  });
  it("reverses seeded day additions and preserves noon across explicit zones", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 70000 }),
        fc.integer({ min: -300, max: 300 }),
        (offset, delta) => {
          const day = new Date(Date.UTC(1900, 0, 1 + offset))
            .toISOString()
            .slice(0, 10);
          expect(D.addTime(D.addTime(day, delta, "day"), -delta, "day")).toBe(
            day,
          );
          expect(D.getDaysDifference(D.addTime(day, delta, "day"), day)).toBe(
            delta,
          );
          for (const zone of [
            "America/New_York",
            "Pacific/Kiritimati",
            "Asia/Kathmandu",
          ])
            expect(D.toDateOnlyString(D.toDateAtNoon(day, zone), zone)).toBe(
              day,
            );
        },
      ),
      { seed: 20261017, numRuns: 150 },
    );
  });
});

it("formats calendar weekdays with the same date in English and Spanish", () => {
  expect(D.formatWeekdayDate("2024-02-29", "en-US")).toBe("Thu, Feb 29, 2024");
  expect(D.formatWeekdayDate("2024-02-29", "es-ES")).toBe("jue, 29 feb 2024");
  expect(() => D.formatWeekdayDate("2025-02-29", "en-US")).toThrow();
});
