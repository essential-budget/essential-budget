import type { CategoryViewRow } from "./category-state.js";
import { categoryTree } from "./category-tree.js";
import { defaultAccountColor } from "./account-grid.js";
import { z } from "zod";
import { categorySnapshotSchema } from "./history.js";

/** The retained tile contrast rule for the opaque six-digit default palette. */
export function categoryTileTextColor(color: string): "#000000" | "#ffffff" {
  z.string()
    .regex(/^#[\da-f]{6}$/i)
    .parse(color);
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! > 0.179
    ? "#000000"
    : "#ffffff";
}

// Retained default palette after child lightening and the 3:1 icon contrast adjustment.
const lightChildren = [
  "#568AE6",
  "#7580FF",
  "#EF697B",
  "#A78826",
  "#4996BA",
  "#88898E",
  "#B3845E",
  "#A27DF8",
];
const darkChildren = [
  "#6099FF",
  "#7580FF",
  "#EF697B",
  "#FFD03A",
  "#64CEFF",
  "#A8A9B0",
  "#F6B581",
  "#A27DF8",
];

function paletteCategoryColor(
  type: CategoryViewRow["type"],
  child: boolean,
  index: number,
  dark: boolean,
): string {
  if (type === "income")
    return child
      ? dark
        ? "#40C79A"
        : "#34A17D"
      : dark
        ? "#10B981"
        : "#0EA774";
  if (!child) return defaultAccountColor(index, dark);
  const palette = dark ? darkChildren : lightChildren;
  return palette[index % palette.length]!;
}

/** Historical colors depend only on the recorded category, never current category order. */
export function defaultHistoryCategoryColor(
  input: unknown,
  dark: boolean,
): string {
  const category = categorySnapshotSchema.parse(input);
  return paletteCategoryColor(
    category.type,
    category.parent !== null,
    category.paletteIndex ?? 0,
    dark,
  );
}

/** Resolve one scoped palette per collection rather than rebuilding a tree for every icon. */
export function createDefaultCategoryColor(
  rows: readonly CategoryViewRow[],
  dark: boolean,
): (category: CategoryViewRow) => string {
  const budgets = new Map<string, Map<string, number>>();
  for (const { row } of categoryTree(rows, "").items) {
    if (row.type === "income") continue;
    let roots = budgets.get(row.budgetId);
    if (!roots) {
      roots = new Map();
      budgets.set(row.budgetId, roots);
    }
    roots.set(row.id, roots.size);
  }
  return (category) => {
    const rootId = category.parentId ?? category.id;
    const index = budgets.get(category.budgetId)?.get(rootId) ?? 0;
    return paletteCategoryColor(
      category.type,
      category.parentId !== null,
      index,
      dark,
    );
  };
}

export function defaultCategoryColor(
  category: CategoryViewRow,
  rows: readonly CategoryViewRow[],
  dark: boolean,
): string {
  return createDefaultCategoryColor(rows, dark)(category);
}
