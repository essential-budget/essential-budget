import { describe, expect, it } from "vitest";
import {
  homeDashboardRequestSchema,
  homeDashboardResultSchema,
  matchesHomeDashboardRequest,
  homeDashboardSnapshot,
} from "../src/home-dashboard.js";
import { id, freeze } from "./fixtures.js";

const row = {
  id: id(1),
  budgetId: id(20),
  budgetName: "Synthetic budget",
  label: "Synthetic item",
};
const result = {
  recentReceipts: [{ ...row, label: null }],
  recentShoppingLists: [row],
  recentRecipes: [row],
  themes: [{ id: id(2), name: "Synthetic theme" }],
  iconSets: [{ id: id(3), name: "Synthetic icons" }],
};
describe("authorized Home summary shapes", () => {
  it("publishes detached immutable collections without freezing caller-owned input", () => {
    const input = structuredClone(result);
    const snapshot = homeDashboardSnapshot(input);
    expect(snapshot).toEqual(input);
    expect(snapshot).not.toBe(input);
    expect(Object.isFrozen(snapshot)).toBe(true);
    for (const key of Object.keys(input) as Array<keyof typeof input>) {
      expect(snapshot[key]).not.toBe(input[key]);
      expect(Object.isFrozen(snapshot[key])).toBe(true);
      expect(Object.isFrozen(snapshot[key][0])).toBe(true);
      expect(Object.isFrozen(input[key][0])).toBe(false);
      expect(() => snapshot[key].pop()).toThrow();
    }
    input.recentReceipts[0]!.budgetName = "Changed after read";
    expect(snapshot.recentReceipts[0]!.budgetName).toBe("Synthetic budget");
    expect(() => homeDashboardSnapshot({})).toThrow();
  });
  it("preserves source labels and nullable receipt names without mutating inputs", () => {
    expect(homeDashboardResultSchema.parse(freeze(result))).toEqual(result);
    expect(matchesHomeDashboardRequest({ recentLimit: 1 }, result)).toBe(true);
    expect(homeDashboardRequestSchema.parse({ recentLimit: 50 })).toEqual({
      recentLimit: 50,
    });
    const empty = {
      recentReceipts: [],
      recentShoppingLists: [],
      recentRecipes: [],
      themes: [],
      iconSets: [],
    };
    expect(matchesHomeDashboardRequest({ recentLimit: 10 }, empty)).toBe(true);
    expect(homeDashboardResultSchema.parse(empty)).toEqual(empty);
  });
  it.each([
    null,
    {},
    [],
    { recentLimit: 0 },
    { recentLimit: 51 },
    { recentLimit: 1.5 },
    { recentLimit: "10" },
    { recentLimit: 10, actorId: id(1) },
  ])("rejects malformed or identity-bearing requests %#", (request) => {
    expect(homeDashboardRequestSchema.safeParse(request).success).toBe(false);
    expect(matchesHomeDashboardRequest(request, result)).toBe(false);
  });
  it.each([
    "recentReceipts",
    "recentShoppingLists",
    "recentRecipes",
    "themes",
    "iconSets",
  ] as const)("rejects duplicate and malformed %s rows", (key) => {
    const first = result[key][0]!;
    for (const rows of [
      [first, first],
      [{ ...first, id: "bad" }],
      [{ ...first, unknown: true }],
    ])
      expect(
        matchesHomeDashboardRequest(
          { recentLimit: 10 },
          { ...result, [key]: rows },
        ),
      ).toBe(false);
  });
  it.each(["recentReceipts", "recentShoppingLists", "recentRecipes"] as const)(
    "rejects %s beyond the requested recent window",
    (key) => {
      const value = { ...result, [key]: [row, { ...row, id: id(9) }] };
      expect(matchesHomeDashboardRequest({ recentLimit: 1 }, value)).toBe(
        false,
      );
      expect(matchesHomeDashboardRequest({ recentLimit: 2 }, value)).toBe(true);
    },
  );
  it("distinguishes invalid labels and missing data from valid empty collections", () => {
    for (const invalid of [
      null,
      {},
      { ...result, extra: true },
      { ...result, recentRecipes: [{ ...row, label: null }] },
      { ...result, recentRecipes: [{ ...row, label: "  " }] },
      { ...result, recentReceipts: [{ ...row, budgetName: "" }] },
      { ...result, recentRecipes: [{ ...row, budgetId: "foreign-text" }] },
      { ...result, iconSets: [{ id: id(3), name: "" }] },
    ])
      expect(matchesHomeDashboardRequest({ recentLimit: 10 }, invalid)).toBe(
        false,
      );
  });
  it("does not turn a recent-item window into an owned asset quota", () => {
    const assets = Array.from({ length: 501 }, (_, index) => ({
      id: id(index + 100),
      name: "Synthetic asset",
    }));
    expect(
      matchesHomeDashboardRequest(
        { recentLimit: 1 },
        { ...result, themes: assets, iconSets: assets },
      ),
    ).toBe(true);
  });
});
