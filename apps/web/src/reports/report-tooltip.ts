type Point = { x: number; y: number };
type Box = { width: number; height: number };
/** Keep the retained right/left/above/below placement order inside the chart. */
export function placeReportTooltip(
  anchor: Point,
  tooltip: Box,
  container: Box,
) {
  const { x, y } = anchor;
  const { width, height } = tooltip;
  const below = container.height - y - 10,
    above = y - 10;
  let top = y - 30;
  if (height > below) {
    top =
      height <= above
        ? y - height - 30
        : above > below
          ? 10
          : Math.max(10, container.height - height - 10);
  }
  top = Math.max(10, top);
  if (x + 15 + width <= container.width - 10)
    return { left: Math.max(10, x + 15), top, side: "right" };
  if (x - 15 - width >= 10) return { left: x - 15 - width, top, side: "left" };
  const left = Math.max(
    10,
    Math.min(container.width - width - 10, x - width / 2),
  );
  if (y - 30 - height >= 10)
    return { left, top: y - 30 - height, side: "above" };
  if (y + 30 + height <= container.height - 10)
    return { left, top: y + 30, side: "below" };
  return { left, top, side: "clamped" };
}
