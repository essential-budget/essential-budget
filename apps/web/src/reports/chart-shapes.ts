export function jaggedBarPath(width: number, height: number) {
  const count = Math.max(3, Math.floor(width / 12));
  const tooth = width / count;
  let path = `M 0 ${height} L 0 6`;
  for (let index = 0; index < count; index++)
    path += ` L ${index * tooth + tooth / 2} 0 L ${(index + 1) * tooth} 6`;
  return `${path} L ${width} ${height} Z`;
}
/** Clip only the top corners, with bounded radii for tiny bars. */
export function roundedTopBarPath(width: number, height: number) {
  const radius = Math.min(4, width / 2, height / 2);
  return `M 0 ${height} L 0 ${radius} Q 0 0 ${radius} 0 L ${width - radius} 0 Q ${width} 0 ${width} ${radius} L ${width} ${height} Z`;
}
