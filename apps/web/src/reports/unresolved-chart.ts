import { scaleBand, scaleLinear } from "d3-scale";
import {
  NumberUtils,
  type UnresolvedReportBill,
} from "@essential-budget/platform";

export const unresolvedColors = Object.freeze({
  overdue: "#ef4444",
  critical: "#eab308",
  warning: "#3b82f6",
  normal: "#22c55e",
});

/** Drawing compression never changes the original integer amount or its identity. */
export function unresolvedBarWeights(
  bills: readonly UnresolvedReportBill[],
  normalize: boolean,
) {
  const weights = bills.map((bill) =>
    normalize ? Math.sqrt(bill.amount) : bill.amount,
  );
  const positive = weights
    .filter((value) => value > 0)
    .toSorted((a, b) => a - b);
  const middle = Math.floor(positive.length / 2);
  const cap =
    normalize && positive.length >= 3
      ? 4 *
        (positive.length % 2 === 0
          ? (positive[middle - 1]! + positive[middle]!) / 2
          : positive[middle]!)
      : Infinity;
  return bills.map((bill, index) => ({
    bill,
    value: Math.min(weights[index]!, cap),
    capped: weights[index]! > cap,
  }));
}
export function unresolvedBarLabel(label: string, mobile: boolean) {
  const limit = mobile ? 12 : 15;
  return label.length <= limit ? label : `${label.slice(0, limit)}...`;
}
export function unresolvedAmountLabel(
  amount: number,
  currency: string,
  locale: string,
  axis = false,
) {
  const major = NumberUtils.currencyToMajorUnits(amount, currency);
  return BigInt(major.split(".")[0]!) >= 1000n
    ? new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(Number(major))
    : axis
      ? new Intl.NumberFormat(locale, {
          style: "currency",
          currency,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(Number(major))
      : NumberUtils.formatCurrency(amount, currency, locale);
}
export function unresolvedJaggedPath(width: number, height: number) {
  const count = Math.max(3, Math.floor(width / 12));
  const tooth = width / count;
  let path = `M 0 ${height} L 0 6`;
  for (let index = 0; index < count; index++)
    path += ` L ${index * tooth + tooth / 2} 0 L ${(index + 1) * tooth} 6`;
  return `${path} L ${width} ${height} Z`;
}
/** Retained band geometry uses stable occurrence keys, including colliding labels. */
export function unresolvedGeometry(input: {
  bills: readonly UnresolvedReportBill[];
  normalize: boolean;
  width: number;
  height: number;
  axisWidth: number;
  fontSize: number;
  longestWidth: number;
  longestHeight: number;
  firstWidth: number;
}) {
  const bars = unresolvedBarWeights(input.bills, input.normalize);
  const mobile = input.width < 768;
  const width = Math.max(
    input.width - input.axisWidth,
    bars.length * 5 * input.fontSize,
    1,
  );
  const bottom = Math.min(
    Math.ceil((input.longestWidth + input.longestHeight) * Math.SQRT1_2) + 20,
    Math.floor(input.height * (mobile ? 0.4 : 0.35)),
  );
  const left =
    Math.ceil(input.firstWidth * Math.SQRT1_2 * (input.normalize ? 0.6 : 1)) +
    5;
  const innerWidth = Math.max(0, width - left - (mobile ? 10 : 20));
  const innerHeight = Math.max(0, input.height - 10 - bottom);
  const x = scaleBand()
    .domain(bars.map(({ bill }) => bill.key))
    .range([0, innerWidth])
    .padding(0.2);
  const maximum = bars.reduce((value, bar) => Math.max(value, bar.value), 0);
  const y = scaleLinear()
    .domain([0, maximum === 0 ? 1 : maximum * 1.05])
    .range([innerHeight, 0])
    .nice();
  const ticks = y
    .ticks(5)
    .filter((value) => Number.isSafeInteger(Math.round(value)));
  return {
    width,
    left,
    bottom,
    innerWidth,
    innerHeight,
    ticks,
    tickPositions: ticks.map(y),
    gridPositions: y.ticks().map(y),
    bars: bars.map((bar) => ({
      ...bar,
      x: x(bar.bill.key)!,
      y: y(bar.value),
      width: x.bandwidth(),
      height: innerHeight - y(bar.value),
    })),
  };
}
