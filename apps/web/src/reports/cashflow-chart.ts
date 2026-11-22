import type { CashflowReport, ReportViewRow } from "@essential-budget/platform";
import { chartOutlierCap, chartSegmentWeights } from "./chart-scaling.js";

export const cashflowColors = Object.freeze({
  income: "#22c55e",
  expense: "#ef4444",
});

/** Accept either a legend path or a chart event's stable occurrence key. */
export function findCashflowNode(
  nodes: CashflowReport["nodes"],
  key: string | null,
): CashflowReport["nodes"][number] | null {
  if (key === null) return null;
  for (const node of nodes) {
    if (node.key === key || (node.kind === "event" && node.id === key))
      return node;
    const child = findCashflowNode(node.children, key);
    if (child) return child;
  }
  return null;
}

type Direction = "income" | "expense";
type SegmentBase = Readonly<{
  key: string;
  amount: number;
  start: number;
  end: number;
}>;
type CashflowSegment = SegmentBase &
  (
    | Readonly<{ kind: "event"; row: ReportViewRow }>
    | Readonly<{ kind: "aggregate"; direction: Direction; eventCount: number }>
  );

/** Consume validated totals and original rows; never recalculate financial aggregates. */
export function cashflowStacks(report: CashflowReport, normalize: boolean) {
  const cap = normalize
    ? chartOutlierCap(
        report.events.map((row) => Math.sqrt(Math.abs(row.amount))),
      )
    : Infinity;
  const netCap = normalize
    ? chartOutlierCap(report.bins.map((bin) => Math.sqrt(Math.abs(bin.net))))
    : Infinity;
  return report.bins.map((bin) => {
    const bar = (direction: Direction) => {
      const amount = bin[direction];
      const raw = normalize ? Math.sqrt(amount) : amount;
      const value = Math.min(raw, cap);
      const rows =
        direction === "income" ? bin.incomeEvents : bin.expenseEvents;
      const key = `${bin.key}:${direction}`;
      let segments: CashflowSegment[];
      if (report.detail === "aggregate") {
        segments =
          value === 0
            ? []
            : [
                Object.freeze({
                  kind: "aggregate",
                  key,
                  direction,
                  amount,
                  start: 0,
                  end: value,
                  eventCount: rows.length,
                }),
              ];
      } else {
        const sorted = rows.toSorted(
          (a, b) =>
            Math.abs(a.amount) - Math.abs(b.amount) ||
            a.key.localeCompare(b.key, "en"),
        );
        const amounts = sorted.map((row) => Math.abs(row.amount));
        const weights = chartSegmentWeights(amounts, amount, normalize);
        let position = 0;
        segments = sorted.map((row, index) => {
          const start = position;
          position =
            index === sorted.length - 1
              ? value
              : Math.min(value, position + weights[index]! * value);
          return Object.freeze({
            kind: "event",
            key: row.key,
            row,
            amount: amounts[index]!,
            start,
            end: position,
          });
        });
      }
      return Object.freeze({
        key,
        direction,
        amount,
        raw,
        value,
        capped: raw > cap,
        segments: Object.freeze(segments),
      });
    };
    const rawNet = normalize
      ? Math.sign(bin.net) * Math.sqrt(Math.abs(bin.net))
      : bin.net;
    return Object.freeze({
      bin,
      income: bar("income"),
      expense: bar("expense"),
      net: Object.freeze({
        amount: bin.net,
        raw: rawNet,
        value: Math.sign(rawNet) * Math.min(Math.abs(rawNet), netCap),
        capped: Math.abs(rawNet) > netCap,
      }),
    });
  });
}
