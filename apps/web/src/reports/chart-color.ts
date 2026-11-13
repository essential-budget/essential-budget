export function shadeChartColor(color: string, percent: number) {
  const change = Math.round(2.55 * percent);
  return `#${[1, 3, 5]
    .map((start) =>
      Math.max(
        0,
        Math.min(
          255,
          Number.parseInt(color.slice(start, start + 2), 16) + change,
        ),
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
