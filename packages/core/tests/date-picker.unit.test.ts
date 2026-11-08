import { expect, it } from "vitest";
import { datePickerSelection, datePickerBounds } from "../src/date-picker.js";
it("ignores month/year browsing and accepts only a valid selected calendar date", () => {
  expect(datePickerSelection("2024-02-29", true)).toBeNull();
  for (const value of [
    "2024-02-29",
    "2024-02-29T23:30:00",
    "2024-02-29T23:30:00Z",
    "2024-02-29T23:30:00-05:00",
  ])
    expect(datePickerSelection(value, false)).toBe("2024-02-29");
  for (const value of [
    null,
    undefined,
    [],
    ["2024-02-29"],
    {},
    0,
    "",
    "2025-02-29",
    "2024-02-29junk",
    "0000-01-01T00:00:00Z",
  ])
    expect(datePickerSelection(value, false)).toBeNull();
});
it("uses explicit date-only bounds, clamps leap years and retains existing dates outside the default window", () => {
  expect(datePickerBounds("2026-11-06", null)).toEqual({
    min: "2021-01-01",
    max: "2031-11-06",
  });
  expect(datePickerBounds("2024-02-29", "2024-01-01")).toEqual({
    min: "2019-01-01",
    max: "2029-02-28",
  });
  expect(datePickerBounds("2026-11-06", "2000-01-01")).toEqual({
    min: "2000-01-01",
    max: "2031-11-06",
  });
  expect(datePickerBounds("2026-11-06", "2040-12-31")).toEqual({
    min: "2021-01-01",
    max: "2040-12-31",
  });
  expect(datePickerBounds("0001-01-01", null)).toEqual({
    min: "0001-01-01",
    max: "0006-01-01",
  });
  expect(datePickerBounds("9999-12-31", null)).toEqual({
    min: "9994-01-01",
    max: "9999-12-31",
  });
  expect(() => datePickerBounds("2025-02-29", null)).toThrow();
  expect(() => datePickerBounds("2026-11-06", "invalid")).toThrow();
});
