import { describe, expect, it } from "vitest";
import {
  reportZoomLevel,
  reportZoomScroll,
  reportLegendLimit,
  reportLegendSize,
  reportBalanceDomain,
} from "../src/reports/chart-layout.js";

describe("report chart geometry", () => {
  it("keeps desktop chart space and mobile half-height while retaining the dimension ceiling", () => {
    expect(reportLegendLimit(false, 1000, 800)).toBe(600);
    expect(reportLegendLimit(false, 400, 800)).toBe(320);
    expect(reportLegendLimit(false, 40, 800)).toBe(0);
    expect(reportLegendLimit(true, 400, 800)).toBe(400);
    expect(reportLegendLimit(true, 400, 2000)).toBe(600);
    expect(reportLegendLimit(true, 400, 0)).toBe(0);
  });
  it("clamps pointer and keyboard sizes without losing the collapsed state", () => {
    expect(reportLegendSize(450, 320)).toBe(320);
    expect(reportLegendSize(-10, 320)).toBe(0);
    expect(reportLegendSize(0, 320)).toBe(0);
    expect(reportLegendSize(250, 320)).toBe(250);
  });
  it("keeps zero in signed balance axes and provides a nondegenerate empty domain", () => {
    const point = (total: number, balance: number) => ({
      date: "2026-01-01",
      total,
      balances: [{ accountId: "account", balance }],
    });
    expect(reportBalanceDomain([])).toEqual([-1, 1]);
    expect(reportBalanceDomain([point(0, 0)])).toEqual([-1, 1]);
    expect(reportBalanceDomain([point(30, 10)])).toEqual([0, 30]);
    expect(reportBalanceDomain([point(-30, -10)])).toEqual([-30, 0]);
    expect(reportBalanceDomain([point(30, -10), point(-20, 40)])).toEqual([
      -20, 40,
    ]);
  });
  it("handles safe integer extremes and large prepared point sets without spread argument limits", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const points = Array.from({ length: 100000 }, (_, i) => ({
      date: "2026-01-01",
      total: i,
      balances: [
        { accountId: "account", balance: i === 0 ? -maximum : maximum },
      ],
    }));
    expect(reportBalanceDomain(points)).toEqual([-maximum, maximum]);
  });
});

describe("report zoom geometry", () => {
  it("retains half to triple zoom and quarter-step choices", () => {
    expect(reportZoomLevel(0)).toBe(0.5);
    expect(reportZoomLevel(1.25)).toBe(1.25);
    expect(reportZoomLevel(4)).toBe(3);
  });
  it("keeps the viewport anchor stable and clamps zoomed-out scrolling", () => {
    expect(
      reportZoomScroll({
        left: 100,
        top: 200,
        x: 50,
        y: 60,
        before: 1,
        after: 2,
      }),
    ).toEqual({ left: 250, top: 460 });
    expect(
      reportZoomScroll({
        left: 0,
        top: 0,
        x: 50,
        y: 60,
        before: 2,
        after: 0.5,
      }),
    ).toEqual({ left: 0, top: 0 });
    expect(
      reportZoomScroll({
        left: 100,
        top: 200,
        x: 50,
        y: 60,
        before: 1,
        after: 1,
      }),
    ).toEqual({ left: 100, top: 200 });
  });
});
