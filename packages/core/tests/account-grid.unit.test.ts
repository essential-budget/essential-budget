import { describe, expect, it } from "vitest";
import type { AccountViewRow } from "../src/account-state.js";
import { defaultAccountColor, filterAccountRows } from "../src/account-grid.js";

describe("default account icon colors", () => {
  it("preserves the default light/dark contrast palette and cycles by visible position", () => {
    expect(
      Array.from({ length: 8 }, (_, i) => defaultAccountColor(i, false)),
    ).toEqual([
      "#3880FF",
      "#5260FF",
      "#EB445A",
      "#BA8E06",
      "#329ECF",
      "#92949C",
      "#C6834E",
      "#8B5CF6",
    ]);
    expect(
      Array.from({ length: 8 }, (_, i) => defaultAccountColor(i, true)),
    ).toEqual([
      "#3880FF",
      "#5260FF",
      "#EB445A",
      "#FFC409",
      "#3DC2FF",
      "#92949C",
      "#F4A261",
      "#8B5CF6",
    ]);
    expect(defaultAccountColor(8, false)).toBe("#3880FF");
    expect(defaultAccountColor(Number.MAX_SAFE_INTEGER, true)).toBe("#8B5CF6");
  });
  it("rejects invalid positions", () => {
    for (const index of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => defaultAccountColor(index, false)).toThrow();
    }
  });
});

it("searches only account names, retains row order, and never mutates its input", () => {
  const row: AccountViewRow = {
    id: "1",
    budgetId: "b",
    name: "Savings",
    description: "Cash reserve",
    iconName: null,
    type: "savings",
    balance: 0,
    bankAccountId: null,
    sortOrder: "1",
    version: 1,
    pending: null,
  };
  const rows = Object.freeze([
    Object.freeze(row),
    Object.freeze({ ...row, id: "2", name: "Cash" }),
    Object.freeze({ ...row, id: "3", name: "Cash for travel" }),
  ]);
  expect(filterAccountRows(rows, "  ")).toBe(rows);
  expect(filterAccountRows(rows, "CASH")).toEqual([rows[1], rows[2]]);
  expect(filterAccountRows(rows, "savings")).toEqual([rows[0]]);
  expect(filterAccountRows(rows, "reserve")).toEqual([]);
  expect(filterAccountRows(rows, " CASH ")).toEqual([]);
  expect(filterAccountRows([], "cash")).toEqual([]);
  expect(rows.map((value) => value.id)).toEqual(["1", "2", "3"]);
});
