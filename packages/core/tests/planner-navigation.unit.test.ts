import { describe, expect, it } from "vitest";
import {
  advancePlannerNavigation,
  plannerNavigationPattern,
  plannerViewModeSchema,
  plannerViewPath,
  readPlannerRoute,
  readPlannerTarget,
  resolvePlannerViewMode,
  type PlannerNavigationMemory,
} from "../src/planner-navigation.js";

const budget = "00000000-0000-4000-8000-000000000020";
const first = "10000000-0000-4000-8000-0000000000aa";
const second = "10000000-0000-4000-8000-0000000000bb";
const path = `/budgets/${budget}/planner`;
const query = `?itemId=${first}&dueDate=2026-11-09`;
const initial: PlannerNavigationMemory = {
  search: null,
  applied: false,
  mode: null,
  focusPending: false,
};
const a = {
  id: "schedule-a:1",
  occurrence: { flowId: first, dueDate: "2026-11-09", payOnDate: "2026-12-09" },
};
const b = {
  id: "schedule-b:1",
  occurrence: {
    flowId: second,
    dueDate: "2026-11-10",
    payOnDate: "2027-01-10",
  },
};
const ready = {
  search: query,
  mode: "calendar" as const,
  ready: true,
  selected: b.id,
  rows: [b, a],
};

describe("Planner route and selection navigation", () => {
  it("recognizes scoped paths and limits offline shell matching to Planner navigation", () => {
    for (const suffix of [
      "",
      "/",
      "/grid",
      "/calendar",
      "/unrecognized",
      "/calendar/",
    ]) {
      expect(readPlannerRoute(path + suffix)?.budgetId).toBe(budget);
      expect(plannerNavigationPattern.test(path + suffix)).toBe(true);
      expect(plannerNavigationPattern.test(path + suffix + query)).toBe(true);
    }
    expect(readPlannerRoute(path)).toEqual({
      budgetId: budget,
      viewMode: undefined,
    });
    expect(readPlannerRoute(path + "/calendar/")).toEqual({
      budgetId: budget,
      viewMode: "calendar",
    });
    for (const invalid of [
      "/",
      "/rest/v1/budgets",
      "/auth/callback",
      "/__eb_archive__/id",
      path + "/grid/extra",
      path + "//",
      path + "ish",
      path + "#fragment",
      path.replace(budget, "invalid"),
    ]) {
      expect(readPlannerRoute(invalid)).toBeNull();
      expect(plannerNavigationPattern.test(invalid)).toBe(false);
    }
    expect(readPlannerRoute(path + query)).toBeNull();
    expect(
      readPlannerRoute(
        path.replace(budget, "00000000-0000-0000-0000-000000000001"),
      ),
    ).toBeNull();
    expect(plannerViewPath(budget, "grid")).toBe(path + "/grid");
    expect(() => plannerViewPath("foreign/path", "grid")).toThrow();
    expect(plannerViewModeSchema.safeParse("GRID").success).toBe(false);
  });

  it("gives explicit URL modes precedence without changing validated saved choices", () => {
    const saved = { version: 1, viewMode: "calendar", forecastYears: 3 };
    expect(resolvePlannerViewMode("grid", saved)).toBe("grid");
    expect(
      resolvePlannerViewMode("calendar", { version: 1, viewMode: "grid" }),
    ).toBe("calendar");
    expect(resolvePlannerViewMode("unknown", saved)).toBe("calendar");
    expect(resolvePlannerViewMode(undefined, {})).toBe("grid");
    expect(resolvePlannerViewMode(undefined, { version: 1 })).toBe("grid");
    expect(
      resolvePlannerViewMode(undefined, { version: 1, viewMode: undefined }),
    ).toBe("grid");
    expect(() => resolvePlannerViewMode("grid", { version: 2 })).toThrow();
    expect(saved).toEqual({
      version: 1,
      viewMode: "calendar",
      forecastYears: 3,
    });
  });

  it("requires unique lowercase flow identity and real original due dates", () => {
    expect(readPlannerTarget(query + "&source=notification")).toEqual({
      itemId: first,
      dueDate: "2026-11-09",
    });
    expect(readPlannerTarget(`?dueDate=2024-02-29&itemId=${first}`)).toEqual({
      itemId: first,
      dueDate: "2024-02-29",
    });
    for (const invalid of [
      "",
      `?itemId=${first}`,
      "?dueDate=2026-11-09",
      query + `&itemId=${first}`,
      query + "&dueDate=2026-11-09",
      query.replace(first, first.toUpperCase()),
      query.replace(first, "%2Fforeign"),
      query.replace("2026-11-09", "2026-02-29"),
      query.replace("2026-11-09", "0000-01-01"),
      query.replace("2026-11-09", "2026-11-09T00:00:00Z"),
      "?itemId=&dueDate=",
    ])
      expect(readPlannerTarget(invalid)).toBeNull();
  });

  it("waits for coherent data and matches flow plus original date while focusing the moved payment date", () => {
    const waiting = advancePlannerNavigation(initial, {
      ...ready,
      ready: false,
    });
    expect(waiting.focus).toBeNull();
    expect(waiting.memory.applied).toBe(false);
    const differentDueDate = {
      ...a,
      id: "schedule-a:2",
      occurrence: { ...a.occurrence, dueDate: "2026-11-10" },
    };
    const result = advancePlannerNavigation(waiting.memory, {
      ...ready,
      rows: [differentDueDate, b, a],
    });
    expect(result.focus).toEqual({ id: a.id, date: "2026-12-09" });
    expect(result.memory).toEqual({
      search: query,
      applied: true,
      mode: "calendar",
      focusPending: false,
    });
    expect(waiting.memory.applied).toBe(false);
    expect(advancePlannerNavigation(result.memory, ready).focus).toBeNull();
  });

  it("reapplies a returning query after unmatched or invalid intermediate navigation", () => {
    const applied = advancePlannerNavigation(initial, ready);
    for (const search of [
      `?itemId=${second}&dueDate=2028-01-01`,
      "?itemId=invalid&dueDate=2026-11-09",
    ]) {
      const away = advancePlannerNavigation(applied.memory, {
        ...ready,
        search,
      });
      expect(away.focus).toBeNull();
      expect(advancePlannerNavigation(away.memory, ready).focus).toEqual({
        id: a.id,
        date: "2026-12-09",
      });
    }
    const pending = advancePlannerNavigation(initial, { ...ready, rows: [b] });
    expect(pending.memory.applied).toBe(false);
    expect(advancePlannerNavigation(pending.memory, ready).focus?.id).toBe(
      a.id,
    );
  });

  it("coordinates successful mode changes and retries without replaying focus on unrelated updates", () => {
    const mounted = advancePlannerNavigation(initial, {
      ...ready,
      mode: "grid",
      search: "",
    });
    expect(mounted.focus).toBeNull();
    const blocked = advancePlannerNavigation(mounted.memory, {
      ...ready,
      search: "",
      ready: false,
    });
    expect(blocked.memory.focusPending).toBe(true);
    expect(blocked.focus).toBeNull();
    const restored = advancePlannerNavigation(blocked.memory, {
      ...ready,
      search: "",
    });
    expect(restored.focus).toEqual({ id: b.id, date: "2027-01-10" });
    expect(
      advancePlannerNavigation(restored.memory, { ...ready, search: "" }).focus,
    ).toBeNull();
    expect(
      advancePlannerNavigation(mounted.memory, {
        ...ready,
        search: "",
        selected: null,
      }).focus,
    ).toBeNull();
    expect(
      advancePlannerNavigation(mounted.memory, {
        ...ready,
        search: "",
        selected: "removed",
      }).memory.focusPending,
    ).toBe(false);
    const linkWins = advancePlannerNavigation(mounted.memory, ready);
    expect(linkWins.focus).toEqual({ id: a.id, date: "2026-12-09" });
    const pendingLink = advancePlannerNavigation(mounted.memory, {
      ...ready,
      rows: [b],
    });
    expect(pendingLink.focus?.id).toBe(b.id);
    expect(pendingLink.memory.applied).toBe(false);
    expect(advancePlannerNavigation(pendingLink.memory, ready).focus?.id).toBe(
      a.id,
    );
  });
});
