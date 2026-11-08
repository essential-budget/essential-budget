import { expect, it } from "vitest";
import { toolbarVisibleCounts } from "../src/toolbar-layout.js";

it("keeps every item when the measured widths and gaps fit exactly", () => {
  expect(
    toolbarVisibleCounts({
      available: 314,
      left: [48, 48, 48],
      right: [48, 48, 48],
      gap: 5.2,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 3, right: 3 });
  expect(
    toolbarVisibleCounts({
      available: 0,
      left: [],
      right: [],
      gap: 5,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 0, right: 0 });
  expect(
    toolbarVisibleCounts({
      available: 48,
      left: [],
      right: [48],
      gap: 5,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 0, right: 1 });
  expect(
    toolbarVisibleCounts({
      available: 48,
      left: [48],
      right: [],
      gap: 5,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 1, right: 0 });
});
it("reserves the overflow trigger and preserves left priority across narrow and enlarged layouts", () => {
  const input = {
    available: 290,
    left: [48, 48, 48],
    right: [48, 48, 48],
    gap: 5.2,
    overflowWidth: 48,
  };
  expect(toolbarVisibleCounts(input)).toEqual({ left: 3, right: 1 });
  expect(toolbarVisibleCounts({ ...input, available: 180 })).toEqual({
    left: 2,
    right: 0,
  });
  expect(toolbarVisibleCounts({ ...input, available: 100 })).toEqual({
    left: 0,
    right: 0,
  });
  expect(toolbarVisibleCounts({ ...input, available: -10 })).toEqual({
    left: 0,
    right: 0,
  });
  expect(
    toolbarVisibleCounts({
      available: 300,
      left: [72, 72],
      right: [72, 72],
      gap: 4.8,
      overflowWidth: 72,
    }),
  ).toEqual({ left: 2, right: 0 });
  expect(input).toEqual({
    available: 290,
    left: [48, 48, 48],
    right: [48, 48, 48],
    gap: 5.2,
    overflowWidth: 48,
  });
});
it("supports a single side, unequal widths and fractional fit boundaries", () => {
  expect(
    toolbarVisibleCounts({
      available: 160,
      left: [],
      right: [25, 60, 80],
      gap: 3,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 0, right: 2 });
  expect(
    toolbarVisibleCounts({
      available: 160,
      left: [25, 60, 80],
      right: [],
      gap: 3,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 2, right: 0 });
  expect(
    toolbarVisibleCounts({
      available: 153.25,
      left: [50.25],
      right: [50, 50],
      gap: 2.5,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 1, right: 1 });
  expect(
    toolbarVisibleCounts({
      available: 152.99,
      left: [50.25],
      right: [50, 50],
      gap: 2.5,
      overflowWidth: 48,
    }),
  ).toEqual({ left: 1, right: 0 });
});
