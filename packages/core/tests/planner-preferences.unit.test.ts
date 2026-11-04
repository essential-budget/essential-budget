import { describe, expect, it } from "vitest";
import {
  plannerFieldSchema,
  requireSavedPlannerPreferences,
} from "../src/planner-preferences.js";
const budgetId = "00000000-0000-4000-8000-000000000020";
const accountId = "00000000-0000-4000-8000-000000000021";
const field = {
  kind: "field",
  field: "name",
  hidden: false,
  width: 123.5,
  flex: null,
  pinned: "left",
  sort: "asc",
  sortIndex: 0,
};
const account = {
  kind: "account",
  budgetId,
  accountId,
  hidden: null,
  flex: 2,
  pinned: null,
  sort: null,
  sortIndex: null,
};
const value = {
  version: 1,
  viewMode: "calendar",
  forecastYears: 5,
  grid: {
    sizingMode: "autoSize",
    autoSizedOnce: true,
    columns: [field, account],
  },
};
describe("retained planner choices and source-scoped account columns", () => {
  it("preserves empty/partial choices, exact order, layout and supported fields without defaults", () => {
    for (const input of [
      {},
      { version: 1 },
      { version: 1, viewMode: "grid", forecastYears: 1 },
      value,
      {
        version: 1,
        grid: { columns: [{ ...account, kind: "historical-account" }] },
      },
      { version: 1, grid: { sizingMode: "flex", columns: [] } },
      {
        version: 1,
        grid: {
          columns: plannerFieldSchema.options.map((field) => ({
            kind: "field",
            field,
          })),
        },
      },
      {
        version: 1,
        grid: {
          columns: [
            { ...field, sortIndex: undefined },
            {
              ...account,
              hidden: true,
              flex: 1.5,
              pinned: "right",
              sort: "desc",
              sortIndex: 1,
            },
          ],
        },
      },
    ]) {
      const before = JSON.stringify(input);
      expect(requireSavedPlannerPreferences(input)).toEqual(input);
      expect(requireSavedPlannerPreferences(input)).not.toBe(input);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
  it("keeps identical account IDs in different source budgets distinct", () => {
    const input = {
      version: 1,
      grid: {
        columns: [
          account,
          { ...account, budgetId: "00000000-0000-4000-8000-000000000022" },
        ],
      },
    };
    expect(requireSavedPlannerPreferences(input)).toEqual(input);
  });
  it.each(
    [
      null,
      [],
      { viewMode: "grid" },
      { version: 2 },
      { version: 1, forecastYears: 0 },
      { version: 1, forecastYears: 6 },
      { version: 1, forecastYears: 1.5 },
      { version: 1, viewMode: "https://example.invalid" },
      { ...value, actorId: accountId },
      { ...value, grid: { columns: [field, field] } },
      { ...value, grid: { columns: [account, account] } },
      {
        ...value,
        grid: {
          columns: [account, { ...account, kind: "historical-account" }],
        },
      },
      ...[
        { ...account, budgetId: undefined },
        { ...account, accountId: "invalid" },
        { ...field, field: "checkbox" },
        { ...field, width: 0 },
        { ...field, width: Number.MAX_SAFE_INTEGER + 1 },
        { ...field, flex: 0 },
        { ...field, sortIndex: 0.5 },
        { ...field, sort: undefined },
        { ...field, sort: null },
        { ...field, hidden: "false" },
        { ...field, pinned: true },
        { ...field, sortIndex: -1 },
        { ...field, secret: "private" },
      ].map((column) => ({ ...value, grid: { columns: [column] } })),
      {
        ...value,
        grid: { columns: [field, { ...account, sort: "desc", sortIndex: 0 }] },
      },
      { ...value, grid: { columns: [], sizingMode: "unknown" } },
    ].map((input) => ({ input })),
  )("rejects malformed or ambiguous retained choices %#", ({ input }) => {
    expect(() => requireSavedPlannerPreferences(input)).toThrow(
      "invalid_input",
    );
  });
});
