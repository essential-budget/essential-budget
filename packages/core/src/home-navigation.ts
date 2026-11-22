import { budgetDestinationSchema } from "./display-preferences.js";
import { plannerViewPath } from "./planner-navigation.js";
import { readReportRoute } from "./report-route.js";
import { uuidSchema } from "./primitives.js";

/** Saved later-feature destinations stay intact while navigation uses an available page. */
export function homeBudgetLink(budgetId: string, input?: unknown) {
  const id = uuidSchema.parse(budgetId);
  const destination = budgetDestinationSchema.parse(
    input === undefined ? { kind: "planner" } : input,
  );
  if (destination.kind === "report") {
    const path = `/budgets/${id}/reports/${destination.report}`;
    const unavailable = readReportRoute(path) === null;
    return {
      path: unavailable ? plannerViewPath(id, "grid") : path,
      unavailable,
    };
  }
  return {
    path: plannerViewPath(
      id,
      destination.kind === "calendar" ? "calendar" : "grid",
    ),
    unavailable: false,
  };
}
