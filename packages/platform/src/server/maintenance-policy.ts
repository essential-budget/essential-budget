import { z } from "zod";
import { changePruneResultSchema } from "@essential-budget/core/change-cursor";

export function maintenanceCanStart(elapsedMs: number): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 40000;
}
export const maintenanceSummarySchema = changePruneResultSchema
  .extend({
    state: z.enum(["complete", "skipped", "interrupted"]),
  })
  .refine(
    (value) =>
      value.state === "complete" ||
      (value.revisions === 0 && value.changes === 0),
  );
