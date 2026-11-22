import { z } from "zod";
import { dateOnlySchema, uuidSchema } from "./primitives.js";
import { requireSavedPlannerPreferences } from "./planner-preferences.js";
import type { Occurrence } from "./occurrences.js";

export const plannerViewModeSchema = z.enum(["grid", "calendar"]);
export type PlannerViewMode = z.infer<typeof plannerViewModeSchema>;
const plannerPathPattern =
  /^\/budgets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/planner(?:\/([^/?#]+))?\/?$/;
/** Only this application path may receive the offline shell; archives/API never match. */
export const plannerNavigationPattern = new RegExp(
  plannerPathPattern.source.slice(0, -1) + "(?:\\?[^#]*)?$",
);

export function readPlannerRoute(pathname: string) {
  const match = plannerPathPattern.exec(pathname);
  if (!match || !uuidSchema.safeParse(match[1]).success) return null;
  return { budgetId: match[1]!, viewMode: match[2] };
}

export function plannerViewPath(
  budgetId: string,
  mode: PlannerViewMode,
): string {
  return `/budgets/${uuidSchema.parse(budgetId)}/planner/${plannerViewModeSchema.parse(mode)}`;
}

export function resolvePlannerViewMode(
  route: string | undefined,
  saved: unknown,
): PlannerViewMode {
  const preferences = requireSavedPlannerPreferences(saved);
  const mode = plannerViewModeSchema.safeParse(route);
  return mode.success
    ? mode.data
    : "viewMode" in preferences
      ? (preferences.viewMode ?? "grid")
      : "grid";
}

const targetSchema = z.strictObject({
  itemId: uuidSchema,
  dueDate: dateOnlySchema,
});
export function readPlannerTarget(search: string) {
  const parameters = new URLSearchParams(search);
  if (
    parameters.getAll("itemId").length !== 1 ||
    parameters.getAll("dueDate").length !== 1
  )
    return null;
  const result = targetSchema.safeParse({
    itemId: parameters.get("itemId"),
    dueDate: parameters.get("dueDate"),
  });
  return result.success ? result.data : null;
}

export interface PlannerNavigationMemory {
  readonly search: string | null;
  readonly applied: boolean;
  readonly mode: PlannerViewMode | null;
  readonly focusPending: boolean;
}
export interface PlannerNavigationEvent {
  readonly id: string;
  readonly occurrence: Pick<Occurrence, "flowId" | "dueDate" | "payOnDate">;
}

/** New query targets win over a prior selection; unmatched queries await coherent data. */
export function advancePlannerNavigation(
  previous: PlannerNavigationMemory,
  input: {
    search: string;
    mode: PlannerViewMode;
    ready: boolean;
    selected: string | null;
    rows: readonly PlannerNavigationEvent[];
  },
) {
  const target = readPlannerTarget(input.search);
  let applied =
    target === null || (previous.search === input.search && previous.applied);
  let focusPending =
    previous.focusPending ||
    (previous.mode !== null && previous.mode !== input.mode);
  let focus: { id: string; date: string } | null = null;
  if (input.ready) {
    const linked =
      !applied && target !== null
        ? input.rows.find(
            (row) =>
              row.occurrence.flowId === target.itemId &&
              row.occurrence.dueDate === target.dueDate,
          )
        : undefined;
    const chosen =
      linked ??
      (focusPending
        ? input.rows.find((row) => row.id === input.selected)
        : undefined);
    if (linked) applied = true;
    if (chosen) focus = { id: chosen.id, date: chosen.occurrence.payOnDate };
    focusPending = false;
  }
  return {
    memory: { search: input.search, applied, mode: input.mode, focusPending },
    focus,
  };
}
export type PlannerFocusRequest = NonNullable<
  ReturnType<typeof advancePlannerNavigation>["focus"]
> & { revision: number };
