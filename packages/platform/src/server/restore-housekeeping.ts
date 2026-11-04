import { restoreHousekeepingResultSchema } from "@essential-budget/core/restore-maintenance";
import { interruptible } from "../async-request.js";
import { maintenanceCanStart } from "./maintenance-policy.js";
import { restoreHousekeepingSummarySchema } from "./restore-maintenance-policy.js";
import {
  runRestoreImageCleanup,
  type RestoreImageCleanupPorts,
} from "./restore-image-cleanup-step.js";
/** One bounded staging purge and one independently fenced retired-image removal. */
export async function maintainRestores(
  ports: {
    housekeeping(request: unknown): Promise<unknown>;
    cleanup: RestoreImageCleanupPorts;
  },
  effects: { now(): number; startedAt: number; signal: AbortSignal },
) {
  let purgedRows = 0,
    closedStages = 0;
  const canStart = () =>
    !effects.signal.aborted &&
    maintenanceCanStart(effects.now() - effects.startedAt);
  const summary = (
    state: "complete" | "skipped" | "interrupted",
    objects: string,
  ) =>
    restoreHousekeepingSummarySchema.parse({
      state,
      purgedRows,
      closedStages,
      objects,
    });
  if (!canStart()) return summary("skipped", "skipped");
  try {
    const result = restoreHousekeepingResultSchema.parse(
      await interruptible(
        ports.housekeeping({ limitRows: 256 }),
        effects.signal,
      ),
    );
    purgedRows = result.removed;
    closedStages = Number(result.state === "absent");
    if (effects.signal.aborted) return summary("interrupted", "skipped");
    if (!canStart()) return summary("complete", "skipped");
    const object = await runRestoreImageCleanup(ports.cleanup, effects.signal);
    return summary(
      object.state === "interrupted" ? "interrupted" : "complete",
      object.state,
    );
  } catch {
    // An uncertain response leaves reconciliation to the next scheduled invocation.
    return summary("interrupted", "skipped");
  }
}
