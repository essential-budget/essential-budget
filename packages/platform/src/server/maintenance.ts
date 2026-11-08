import { changePruneResultSchema } from "@essential-budget/core/change-cursor";
import { interruptible } from "../async-request.js";
import {
  maintenanceCanStart,
  maintenanceSummarySchema,
} from "./maintenance-policy.js";

/** One bounded atomic cleanup; an unknown reply is never replayed here. */
export async function maintainChanges(
  prune: () => Promise<unknown>,
  effects: { now(): number; startedAt: number; signal: AbortSignal },
) {
  if (
    effects.signal.aborted ||
    !maintenanceCanStart(effects.now() - effects.startedAt)
  )
    return maintenanceSummarySchema.parse({
      state: "skipped",
      revisions: 0,
      changes: 0,
    });
  try {
    const result = changePruneResultSchema.parse(
      await interruptible(prune(), effects.signal),
    );
    return maintenanceSummarySchema.parse({ state: "complete", ...result });
  } catch {
    return maintenanceSummarySchema.parse({
      state: "interrupted",
      revisions: 0,
      changes: 0,
    });
  }
}
