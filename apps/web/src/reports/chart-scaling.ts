/** Visual weights only: money remains in the shared report's integer amounts. */
export function chartOutlierCap(weights: readonly number[]) {
  const positive = weights
    .filter((value) => value > 0)
    .toSorted((a, b) => a - b);
  if (positive.length < 3) return Infinity;
  const middle = Math.floor(positive.length / 2);
  return (
    4 *
    (positive.length % 2 === 0
      ? (positive[middle - 1]! + positive[middle]!) / 2
      : positive[middle]!)
  );
}

/** Retain small event segments without changing their amounts or a bar's total height. */
export function chartSegmentWeights(
  amounts: readonly number[],
  total: number,
  normalize: boolean,
) {
  if (!normalize)
    return amounts.map((amount) => (total > 0 ? amount / total : 0));
  if (amounts.length === 0) return [];
  if (amounts.length === 1) return [1];
  const roots = amounts.map(Math.sqrt);
  const cap = chartOutlierCap(roots);
  const weights = roots.map((value) => Math.min(value, cap));
  const sum = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((value) => (sum === 0 ? 1 / weights.length : value / sum));
}
