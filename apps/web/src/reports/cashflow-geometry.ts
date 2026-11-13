import { scaleBand, scaleLinear } from "d3-scale";
import { curveMonotoneX, line } from "d3-shape";
import { DateUtils, type CashflowReport } from "@essential-budget/platform";
import { cashflowStacks } from "./cashflow-chart.js";
import { jaggedBarPath, roundedTopBarPath } from "./chart-shapes.js";

export function cashflowTooltipLeft(
  center: number,
  width: number,
  container: number,
  mobile: boolean,
) {
  return mobile
    ? (container - width) / 2
    : Math.max(8, Math.min(container - width - 8, center - width / 2));
}

export function cashflowPeriodLabel(
  bin: CashflowReport["bins"][number],
  period: CashflowReport["period"],
  locale: string,
) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    ...(period === "yearly" ? {} : { day: "numeric" as const }),
    ...(period === "daily"
      ? { weekday: "long" as const }
      : period === "weekly"
        ? { weekday: "short" as const }
        : {}),
  }).format(DateUtils.toDateAtNoon(bin.start, "UTC"));
}

/** Stable date bands and retained paired-bar geometry; visual coordinates never replace money. */
export function cashflowGeometry(input: {
  report: CashflowReport;
  normalize: boolean;
  width: number;
  height: number;
  axisWidth: number;
}) {
  const stacks = cashflowStacks(input.report, input.normalize);
  const width = Math.max(input.width - input.axisWidth, stacks.length * 180, 1);
  const innerWidth = Math.max(0, width - (input.width < 768 ? 10 : 20));
  const innerHeight = Math.max(0, input.height - 120);
  const x = scaleBand()
    .domain(stacks.map((stack) => stack.bin.key))
    .range([0, innerWidth])
    .padding(0.3);
  const maximum = stacks.reduce(
    (value, stack) =>
      Math.max(value, stack.income.value, stack.expense.value, stack.net.value),
    0,
  );
  const minimum = stacks.reduce(
    (value, stack) => Math.min(value, stack.net.value),
    0,
  );
  const y = scaleLinear()
    .domain([
      minimum * 1.15,
      maximum === 0 && minimum === 0 ? 1 : maximum * 1.15,
    ])
    .range([innerHeight, 0])
    .nice();
  const baseline = y(0);
  const barWidth = x.bandwidth() / 2;
  const groups = stacks.map((stack) => {
    const left = x(stack.bin.key)!;
    const bar = (direction: "income" | "expense") => {
      const source = stack[direction];
      const top = y(source.value);
      const height = Math.max(0, baseline - top - 1);
      return {
        ...source,
        x: left + (direction === "income" ? -2 : barWidth + 2),
        y: top,
        width: barWidth,
        height,
        clip: source.capped
          ? jaggedBarPath(barWidth, height + 6)
          : roundedTopBarPath(barWidth, height),
        segments: source.segments.map((segment) => ({
          segment,
          y: y(segment.end),
          height: Math.max(
            0,
            y(segment.start) - y(segment.end) - (segment.start === 0 ? 1 : 0),
          ),
        })),
      };
    };
    return {
      ...stack,
      center: left + x.bandwidth() / 2,
      income: bar("income"),
      expense: bar("expense"),
      netY: y(stack.net.value),
    };
  });
  const ticks = y
    .ticks(5)
    .filter((value) => Number.isSafeInteger(Math.round(value)));
  return {
    width,
    innerWidth,
    innerHeight,
    baseline,
    xAxisY: Math.max(baseline + 41, innerHeight),
    ticks,
    tickPositions: ticks.map(y),
    gridPositions: y.ticks().map(y),
    groups,
    trend: line<(typeof groups)[number]>()
      .curve(curveMonotoneX)
      .x((group) => group.center)
      .y((group) => group.netY)(groups),
  };
}
