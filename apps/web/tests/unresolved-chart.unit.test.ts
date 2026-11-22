import { expect, it } from "vitest";
import {
  unresolvedAmountLabel,
  unresolvedBarLabel,
  unresolvedBarWeights,
  unresolvedGeometry,
  unresolvedJaggedPath,
} from "../src/reports/unresolved-chart.js";
import { placeReportTooltip } from "../src/reports/report-tooltip.js";
import { barsFixture } from "./report-unresolved-fixture.js";

it("retains every actual amount while compressing positive weights with the retained median cap", () => {
  const bills = barsFixture();
  const before = JSON.stringify(bills);
  expect(
    unresolvedBarWeights(bills, true).map(({ value, capped }) => ({
      value,
      capped,
    })),
  ).toEqual([
    { value: 100, capped: false },
    { value: 100, capped: false },
    { value: 400, capped: true },
    { value: 0, capped: false },
  ]);
  expect(
    unresolvedBarWeights(barsFixture([100, 400, 900, 1000000]), true).map(
      (bar) => bar.value,
    ),
  ).toEqual([10, 20, 30, 100]);
  expect(unresolvedBarWeights(bills, false).map((bar) => bar.value)).toEqual([
    10000, 10000, 100000000, 0,
  ]);
  expect(
    unresolvedBarWeights(bills.slice(0, 2), true).map((bar) => bar.value),
  ).toEqual([100, 100]);
  expect(unresolvedBarWeights([], true)).toEqual([]);
  expect(JSON.stringify(bills)).toBe(before);
  expect(unresolvedBarWeights(bills, true)[0]!.bill).toBe(bills[0]);
});
it("keeps label limits and exact localized amounts independently of drawing normalization", () => {
  expect(unresolvedBarLabel("1234567890123", true)).toBe("123456789012...");
  expect(unresolvedBarLabel("1234567890123", false)).toBe("1234567890123");
  expect(unresolvedBarLabel("1234567890123456", false)).toBe(
    "123456789012345...",
  );
  expect(unresolvedAmountLabel(0, "USD", "en-US")).toBe("$0.00");
  expect(unresolvedAmountLabel(0, "USD", "en-US", true)).toBe("$0");
  expect(unresolvedAmountLabel(12345, "USD", "en-US", true)).toBe("$123");
  expect(unresolvedAmountLabel(12345, "USD", "en-US")).toBe("$123.45");
  expect(unresolvedAmountLabel(123456, "USD", "en-US")).toBe("$1.2K");
  expect(unresolvedAmountLabel(1234, "JPY", "en-US")).toBe("¥1.2K");
  expect(unresolvedAmountLabel(1234, "KWD", "en-US")).toBe("KWD 1.234");
  expect(unresolvedAmountLabel(12345, "EUR", "es-ES")).toBe("123,45 €");
  expect(() =>
    unresolvedAmountLabel(Number.MAX_SAFE_INTEGER + 1, "USD", "en-US"),
  ).toThrow();
});
it("places colliding labels at separate stable bands and preserves margins, caps and zero data", () => {
  const input = {
    bills: barsFixture(),
    normalize: true,
    width: 800,
    height: 500,
    axisWidth: 0,
    fontSize: 13,
    longestWidth: 100,
    longestHeight: 13,
    firstWidth: 40,
  };
  const drawing = unresolvedGeometry(input);
  expect(drawing.width).toBe(800);
  expect(drawing.left).toBe(22);
  expect(drawing.bottom).toBe(100);
  expect(drawing.innerHeight).toBe(390);
  expect(drawing.ticks.length).toBeLessThan(drawing.gridPositions.length);
  expect(new Set(drawing.bars.map((bar) => bar.x)).size).toBe(4);
  expect(drawing.bars.map((bar) => bar.bill.key)).toEqual([
    "bill-0",
    "bill-1",
    "bill-2",
    "bill-3",
  ]);
  expect(drawing.bars[3]!.height).toBe(0);
  expect(drawing.bars[2]!.capped).toBe(true);
  const mobile = unresolvedGeometry({
    ...input,
    width: 200,
    height: 100,
    normalize: false,
    axisWidth: 50,
  });
  expect(mobile.width).toBe(260);
  expect(mobile.bottom).toBe(40);
  expect(mobile.left).toBe(34);
  const empty = unresolvedGeometry({
    ...input,
    bills: [],
    width: 0,
    height: 0,
  });
  expect(empty.bars).toEqual([]);
  expect(empty.innerWidth).toBe(0);
  expect(empty.innerHeight).toBe(0);
  const large = unresolvedGeometry({
    ...input,
    bills: barsFixture([Number.MAX_SAFE_INTEGER]),
    normalize: false,
  });
  expect(
    large.ticks.every((value) => Number.isSafeInteger(Math.round(value))),
  ).toBe(true);
  expect(large.bars[0]!.height).toBeGreaterThan(0);
  const zeros = unresolvedGeometry({ ...input, bills: barsFixture([0, 0]) });
  expect(zeros.bars.every((bar) => bar.height === 0)).toBe(true);
  expect(zeros.tickPositions.every(Number.isFinite)).toBe(true);
  expect(unresolvedJaggedPath(12, 50)).toBe(
    "M 0 50 L 0 6 L 2 0 L 4 6 L 6 0 L 8 6 L 10 0 L 12 6 L 12 50 Z",
  );
  expect(unresolvedJaggedPath(48, 50).match(/ L /g)).toHaveLength(10);
});
it.each([
  [
    { x: 100, y: 100 },
    { width: 200, height: 100 },
    { width: 800, height: 600 },
    { left: 115, top: 70, side: "right" },
  ],
  [
    { x: -30, y: 0 },
    { width: 200, height: 100 },
    { width: 800, height: 600 },
    { left: 10, top: 10, side: "right" },
  ],
  [
    { x: 750, y: 500 },
    { width: 200, height: 150 },
    { width: 800, height: 600 },
    { left: 535, top: 320, side: "left" },
  ],
  [
    { x: 150, y: 500 },
    { width: 200, height: 100 },
    { width: 300, height: 600 },
    { left: 50, top: 370, side: "above" },
  ],
  [
    { x: 150, y: 30 },
    { width: 200, height: 100 },
    { width: 300, height: 600 },
    { left: 50, top: 60, side: "below" },
  ],
  [
    { x: 150, y: 90 },
    { width: 200, height: 180 },
    { width: 300, height: 120 },
    { left: 50, top: 10, side: "clamped" },
  ],
  [
    { x: 20, y: 30 },
    { width: 200, height: 100 },
    { width: 100, height: 100 },
    { left: 10, top: 10, side: "clamped" },
  ],
])(
  "retains measured tooltip placement %j",
  (anchor, tooltip, container, expected) => {
    expect(placeReportTooltip(anchor, tooltip, container)).toEqual(expected);
  },
);
