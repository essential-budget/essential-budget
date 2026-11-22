import { describe, expect, it } from "vitest";
import {
  reportIdSchema,
  requireSavedDisplayPreferences,
} from "../src/display-preferences.js";

describe("retained display choices", () => {
  it("preserves absent choices, explicit supported scale and each app destination without defaults", () => {
    const values = [
      {},
      { version: 1 },
      ...["short", "medium", "long"].map((dateFormat) => ({
        version: 1,
        dateFormat,
      })),
      { version: 1, fontScale: 0.75 },
      { version: 1, fontScale: 2 },
      { version: 1, fontScale: 1.125 },
      { version: 1, budgetDestination: { kind: "planner" } },
      { version: 1, budgetDestination: { kind: "calendar" } },
      ...reportIdSchema.options.map((report) => ({
        version: 1,
        fontScale: 1,
        budgetDestination: { kind: "report", report },
      })),
    ];
    for (const input of values) {
      const before = JSON.stringify(input);
      expect(requireSavedDisplayPreferences(input)).toEqual(input);
      expect(requireSavedDisplayPreferences(input)).not.toBe(input);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
  it.each(
    [
      null,
      [],
      { fontScale: 1 },
      { dateFormat: "short" },
      ...[null, 0, true, {}, [], "locale", "full"].map((dateFormat) => ({
        version: 1,
        dateFormat,
      })),
      { version: 2 },
      { version: "1" },
      { version: 1, fontScale: null },
      { version: 1, fontScale: 0.749 },
      { version: 1, fontScale: 2.001 },
      { version: 1, fontScale: "1" },
      { version: 1, fontScale: Infinity },
      { version: 1, fontScale: NaN },
      { version: 1, actorId: "synthetic" },
      { version: 1, budgetDestination: null },
      { version: 1, budgetDestination: "planner" },
      {
        version: 1,
        budgetDestination: { kind: "url", url: "https://example.invalid" },
      },
      {
        version: 1,
        budgetDestination: { kind: "planner", report: "insights" },
      },
      { version: 1, budgetDestination: { kind: "report" } },
      {
        version: 1,
        budgetDestination: { kind: "report", report: "receipt-area" },
      },
      { version: 1, budgetDestination: { kind: "report", report: "cashflow" } },
      {
        version: 1,
        budgetDestination: {
          kind: "report",
          report: "https://example.invalid",
        },
      },
    ].map((input) => ({ input })),
  )(
    "rejects unsupported, ambiguous or authority-bearing preferences %#",
    ({ input }) => {
      expect(() => requireSavedDisplayPreferences(input)).toThrow(
        "invalid_input",
      );
    },
  );
});
