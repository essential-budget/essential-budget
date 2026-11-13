import { expect, it } from "vitest";
import { cashflowStacks } from "../src/reports/cashflow-chart.js";
import {
  chartOutlierCap,
  chartSegmentWeights,
} from "../src/reports/chart-scaling.js";
import { cashflowFixture } from "./report-cashflow-fixture.js";

it("caps positive drawing weights at four times the median only with enough positive observations", () => {
  expect(chartOutlierCap([])).toBe(Infinity);
  expect(chartOutlierCap([0, 10, 20])).toBe(Infinity);
  expect(chartOutlierCap([1000, 0, 10, 10])).toBe(40);
  expect(chartOutlierCap([1000, 10, 30, 20])).toBe(100);
});

it("distributes event weights with retained local caps, zeros and unscaled proportions", () => {
  expect(chartSegmentWeights([], 0, true)).toEqual([]);
  expect(chartSegmentWeights([0], 0, true)).toEqual([1]);
  expect(chartSegmentWeights([0, 0], 0, true)).toEqual([0.5, 0.5]);
  expect(chartSegmentWeights([0, 0], 0, false)).toEqual([0, 0]);
  expect(chartSegmentWeights([100, 300], 400, false)).toEqual([0.25, 0.75]);
  expect(chartSegmentWeights([100, 100, 1000000, 0], 1000200, true)).toEqual([
    1 / 6,
    1 / 6,
    2 / 3,
    0,
  ]);
  expect(chartSegmentWeights([100, 400, 900, 1000000], 1001400, true)).toEqual([
    1 / 16,
    2 / 16,
    3 / 16,
    10 / 16,
  ]);
});

it("preserves exact integer amounts and original rows while ordering distinct repeated-label schedule positions", () => {
  const report = cashflowFixture([
    { income: [300, 100, 100], expense: [200, 0] },
  ]);
  const before = JSON.stringify(report);
  const [stack] = cashflowStacks(report, false);
  expect(stack!.bin).toBe(report.bins[0]);
  expect(stack!.income).toMatchObject({
    amount: 500,
    value: 500,
    capped: false,
  });
  expect(
    stack!.income.segments.map(({ key, amount, start, end }) => ({
      key,
      amount,
      start,
      end,
    })),
  ).toEqual([
    { key: "schedule-0-income-1:1", amount: 100, start: 0, end: 100 },
    { key: "schedule-0-income-2:1", amount: 100, start: 100, end: 200 },
    { key: "schedule-0-income-0:1", amount: 300, start: 200, end: 500 },
  ]);
  const first = stack!.income.segments[0]!;
  expect(first.kind).toBe("event");
  if (first.kind !== "event") throw new Error("Expected event");
  expect(first.row).toBe(report.incomeEvents[1]);
  expect(
    stack!.expense.segments.map(({ amount, start, end }) => ({
      amount,
      start,
      end,
    })),
  ).toEqual([
    { amount: 0, start: 0, end: 0 },
    { amount: 200, start: 0, end: 200 },
  ]);
  expect(stack!.net).toEqual({
    amount: 300,
    raw: 300,
    value: 300,
    capped: false,
  });
  expect(Object.isFrozen(stack)).toBe(true);
  expect(Object.isFrozen(first)).toBe(true);
  expect(JSON.stringify(report)).toBe(before);
});

it("scales total heights independently of segment count and weights each segment inside its own bar", () => {
  const report = cashflowFixture([{ income: [400, 400], expense: [755] }]);
  const [stack] = cashflowStacks(report, true);
  expect(stack!.income.value).toBe(Math.sqrt(800));
  expect(stack!.expense.value).toBe(Math.sqrt(755));
  expect(stack!.income.value).toBeGreaterThan(stack!.expense.value);
  expect(stack!.income.segments[0]!.end).toBe(stack!.income.value / 2);
  expect(stack!.income.segments[1]!.end).toBe(stack!.income.value);
  expect(stack!.net.value).toBe(Math.sqrt(45));
});

it("caps bars from individual events and signed net trends from separate period totals", () => {
  const report = cashflowFixture([
    { income: [100, 100, 1000000], expense: [] },
    { income: [], expense: [100] },
    { income: [100], expense: [] },
    { income: [0], expense: [0] },
  ]);
  const stacks = cashflowStacks(report, true);
  expect(stacks[0]!.income).toMatchObject({
    amount: 1000200,
    value: 40,
    capped: true,
  });
  expect(stacks[0]!.income.segments.map(({ amount }) => amount)).toEqual([
    100, 100, 1000000,
  ]);
  expect(stacks[0]!.income.segments[0]!.end).toBeCloseTo(40 / 6);
  expect(stacks[0]!.income.segments[2]!.end).toBe(40);
  expect(stacks.map((stack) => stack.net.value)).toEqual([40, -10, 10, 0]);
  expect(stacks.map((stack) => stack.net.capped)).toEqual([
    true,
    false,
    false,
    false,
  ]);
  const negative = cashflowStacks(
    cashflowFixture([
      { income: [], expense: [1000000] },
      { income: [], expense: [100] },
      { income: [], expense: [100] },
    ]),
    true,
  );
  expect(negative[0]!.net).toEqual({
    amount: -1000000,
    raw: -1000,
    value: -40,
    capped: true,
  });
});

it("keeps yearly net variation when individual events share a smaller bar cap", () => {
  const stacks = cashflowStacks(
    cashflowFixture(
      [
        { income: Array<number>(100).fill(100), expense: [] },
        { income: Array<number>(400).fill(100), expense: [] },
        { income: Array<number>(900).fill(100), expense: [] },
      ],
      "aggregate",
    ),
    true,
  );
  expect(stacks.map((stack) => stack.income.value)).toEqual([40, 40, 40]);
  expect(stacks.map((stack) => stack.net.value)).toEqual([100, 200, 300]);
});

it("makes aggregate blocks identify a period and direction without exposing a constituent event", () => {
  const report = cashflowFixture(
    [
      { income: [100, 200], expense: [50] },
      { income: [0], expense: [] },
    ],
    "aggregate",
  );
  const [first, empty] = cashflowStacks(report, false);
  expect(first!.income.segments).toEqual([
    {
      kind: "aggregate",
      key: "period:0:income",
      direction: "income",
      amount: 300,
      start: 0,
      end: 300,
      eventCount: 2,
    },
  ]);
  expect(first!.expense.segments).toEqual([
    {
      kind: "aggregate",
      key: "period:0:expense",
      direction: "expense",
      amount: 50,
      start: 0,
      end: 50,
      eventCount: 1,
    },
  ]);
  expect(empty!.income.segments).toEqual([]);
  expect(empty!.expense.segments).toEqual([]);
  expect(first!.income.segments[0]).not.toHaveProperty("row");
});

it("handles absent bins and zero segments without losing their identities or producing nonfinite coordinates", () => {
  expect(cashflowStacks(cashflowFixture([]), true)).toEqual([]);
  for (const normalize of [false, true]) {
    const [stack] = cashflowStacks(
      cashflowFixture([{ income: [0, 0], expense: [] }]),
      normalize,
    );
    expect(stack!.income.value).toBe(0);
    expect(
      stack!.income.segments.map(({ start, end }) => ({ start, end })),
    ).toEqual([
      { start: 0, end: 0 },
      { start: 0, end: 0 },
    ]);
    expect(stack!.expense.segments).toEqual([]);
  }
});

it("retains the largest safe monetary amount through compressed and exact drawing modes", () => {
  const report = cashflowFixture([
    { income: [], expense: [Number.MAX_SAFE_INTEGER] },
  ]);
  for (const normalize of [true, false]) {
    const [stack] = cashflowStacks(report, normalize);
    expect(stack!.expense.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(stack!.expense.segments[0]!.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(stack!.expense.segments[0]!.end).toBe(stack!.expense.value);
    expect(Number.isFinite(stack!.net.value)).toBe(true);
    expect(stack!.net.amount).toBe(-Number.MAX_SAFE_INTEGER);
  }
});
