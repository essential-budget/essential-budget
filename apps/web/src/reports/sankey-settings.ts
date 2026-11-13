import type { SavedChartPreferences } from "@essential-budget/platform";

type Preferences = NonNullable<
  Extract<SavedChartPreferences, { version: 1 }>["sankey"]
>;
type Dimension = "nodePaddingEm" | "nodeWidthEm" | "columnSpacingEm";
function minimumSpacing(width: number) {
  // Round outward so binary addition cannot narrow the saved decimal gap.
  return Math.max(6.25, (width + 3) * (1 + Number.EPSILON));
}
export function sankeyDimensionControls(
  preferences: Preferences,
  mobile: boolean,
) {
  const width = preferences.nodeWidthEm ?? 1.8125;
  const minimum = minimumSpacing(width);
  return [
    {
      key: "nodePaddingEm" as const,
      min: 0.9375,
      max: 3.75,
      value: preferences.nodePaddingEm ?? 1.21875,
    },
    { key: "nodeWidthEm" as const, min: 0.625, max: 12.5, value: width },
    {
      key: "columnSpacingEm" as const,
      min: minimum,
      max: 31.25,
      value: Math.max(
        minimum,
        preferences.columnSpacingEm ?? (mobile ? 10 : 13.75),
      ),
    },
  ].map((control) =>
    Object.freeze({
      ...control,
      percent: Math.round(
        ((control.value - control.min) / (control.max - control.min)) * 100,
      ),
    }),
  );
}
export function changeSankeyDimension(
  preferences: Preferences,
  key: Dimension,
  percent: number,
  mobile: boolean,
) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  const control = sankeyDimensionControls(preferences, mobile).find(
    (value) => value.key === key,
  )!;
  const value = control.min + (percent / 100) * (control.max - control.min);
  return {
    ...preferences,
    [key]: value,
    ...(key === "nodeWidthEm"
      ? {
          columnSpacingEm: Math.max(
            minimumSpacing(value),
            preferences.columnSpacingEm ?? (mobile ? 10 : 13.75),
          ),
        }
      : {}),
  };
}
