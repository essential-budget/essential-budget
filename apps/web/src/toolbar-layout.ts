/** Preserve the retained toolbar's left-first priority using measured CSS pixels. */
export function toolbarVisibleCounts(input: {
  available: number;
  left: readonly number[];
  right: readonly number[];
  gap: number;
  overflowWidth: number;
}): { left: number; right: number } {
  const width = (items: readonly number[]) =>
    items.reduce(
      (sum, item, index) => sum + item + (index > 0 ? input.gap : 0),
      0,
    );
  const leftWidth = width(input.left);
  const rightWidth = width(input.right);
  const between = input.left.length && input.right.length ? input.gap : 0;
  if (leftWidth + rightWidth + between <= input.available)
    return { left: input.left.length, right: input.right.length };
  const count = (items: readonly number[], available: number) => {
    let used = 0,
      visible = 0;
    for (const item of items) {
      const next = used + item + (visible > 0 ? input.gap : 0);
      if (next > available) break;
      used = next;
      visible++;
    }
    return visible;
  };
  const available = input.available - input.overflowWidth - input.gap;
  const left = count(input.left, available);
  const right =
    left === input.left.length
      ? count(input.right, available - leftWidth - (left > 0 ? input.gap : 0))
      : 0;
  return { left, right };
}
