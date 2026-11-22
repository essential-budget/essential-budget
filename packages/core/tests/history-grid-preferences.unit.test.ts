import { describe, expect, it } from "vitest";
import {
  defaultHistoryGridLayout,
  historyGridLayoutSchema,
  historyGridStatuses,
  resetHistoryGrid,
  reorderHistoryGridColumns,
  resizeHistoryGrid,
  captureHistoryGridLayout,
  gridLayoutsSchema,
} from "../src/grid-preferences.js";
import { preferencesSchema } from "../src/localization.js";
import { requireSavedDisplayPreferences } from "../src/display-preferences.js";

describe("portable History layout and status selection", () => {
  it("defaults to all eight columns and both statuses while retaining absence in saved preferences", () => {
    const layout = defaultHistoryGridLayout(false);
    expect(layout).toEqual({
      version: 2,
      sizingMode: "flex",
      autoSizedOnce: false,
      columns: [
        "status",
        "name",
        "category",
        "account",
        "amount",
        "due",
        "paid",
        "actionDate",
      ].map((colId) => ({ colId, hide: false })),
    });
    expect(defaultHistoryGridLayout(true).sizingMode).toBe("autoSize");
    expect(historyGridStatuses(layout)).toEqual(["resolved", "deleted"]);
    const gridLayouts = { history: layout };
    expect(gridLayoutsSchema.parse(gridLayouts)).toEqual(gridLayouts);
    expect(requireSavedDisplayPreferences({ version: 1, gridLayouts })).toEqual(
      { version: 1, gridLayouts },
    );
    const preferences = {
      language: "en",
      formatLocale: "en-US",
      theme: "system",
      gridLayouts,
    };
    expect(preferencesSchema.parse(preferences)).toEqual(preferences);
  });
  it.each(
    [[], ["resolved"], ["deleted"], ["deleted", "resolved"]].map(
      (statuses) => ({ statuses }),
    ),
  )(
    "retains explicit selection %j through reorder, sizing, measurement and column reset",
    ({ statuses }) => {
      const layout = historyGridLayoutSchema.parse({
        ...defaultHistoryGridLayout(true),
        statuses,
      });
      const before = structuredClone(layout);
      const reordered = reorderHistoryGridColumns(layout, 7, 0);
      expect(reordered.columns[0]!.colId).toBe("actionDate");
      const resized = resizeHistoryGrid(reordered, "flex");
      const measured = captureHistoryGridLayout(layout, [
        { colId: "icon", width: 20 },
        ...layout.columns.map((column, index) => ({
          ...column,
          width: index === 0 ? 1 : 150.6,
        })),
      ]);
      expect(measured.columns[0]!.width).toBe(60);
      expect(measured.columns[1]!.width).toBe(151);
      const reset = resetHistoryGrid(measured, false);
      expect(reset.columns).toEqual(defaultHistoryGridLayout(false).columns);
      const expected = ["resolved", "deleted"].filter((value) =>
        statuses.includes(value),
      );
      for (const value of [reordered, resized, measured, reset])
        expect(historyGridStatuses(value)).toEqual(expected);
      expect(layout).toEqual(before);
    },
  );
  it("resets an unspecified filter without materializing a stored choice", () => {
    const original = defaultHistoryGridLayout(true);
    expect(resetHistoryGrid(original, false)).toEqual(
      defaultHistoryGridLayout(false),
    );
    expect(reorderHistoryGridColumns(original, -1, 0)).toEqual(original);
  });
  it.each([
    { statuses: null },
    { statuses: ["pending"] },
    { statuses: ["resolved", "resolved"] },
    { statuses: ["resolved", "deleted", "resolved"] },
    { statuses: [null] },
    { version: 1 },
    { sizingMode: "automatic" },
    { extra: true },
    { columns: [] },
    {
      columns: [
        ...defaultHistoryGridLayout(false).columns,
        { colId: "icon", hide: false },
      ],
    },
    {
      columns: defaultHistoryGridLayout(false).columns.map(() => ({
        colId: "name",
        hide: false,
      })),
    },
    {
      columns: defaultHistoryGridLayout(false).columns.map((column) => ({
        ...column,
        width: 100,
      })),
    },
  ])("rejects malformed layouts or filters %#", (patch) => {
    const value = { ...defaultHistoryGridLayout(false), ...patch };
    expect(historyGridLayoutSchema.safeParse(value).success).toBe(false);
    expect(() => historyGridStatuses(value)).toThrow();
  });
});
