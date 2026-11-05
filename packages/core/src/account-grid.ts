import type { AccountViewRow } from "./account-state.js";
import { countSchema } from "./primitives.js";

// Default theme palette after the retained 3:1 icon-contrast adjustment.
const light = [
  "#3880FF",
  "#5260FF",
  "#EB445A",
  "#BA8E06",
  "#329ECF",
  "#92949C",
  "#C6834E",
  "#8B5CF6",
];
const dark = [
  "#3880FF",
  "#5260FF",
  "#EB445A",
  "#FFC409",
  "#3DC2FF",
  "#92949C",
  "#F4A261",
  "#8B5CF6",
];
export function defaultAccountColor(
  index: number,
  darkBackground: boolean,
): string {
  const palette = darkBackground ? dark : light;
  return palette[countSchema.parse(index) % palette.length]!;
}

/** The retained account search matches names and keeps the authoritative row order. */
export function filterAccountRows(
  rows: readonly AccountViewRow[],
  query: string,
): readonly AccountViewRow[] {
  const needle = query.toLowerCase();
  return needle.trim()
    ? rows.filter((row) => row.name.toLowerCase().includes(needle))
    : rows;
}
