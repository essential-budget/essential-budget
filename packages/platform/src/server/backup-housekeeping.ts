import { requireBackupHousekeeping } from "@essential-budget/core/backup-maintenance";
import { interruptible } from "../async-request.js";
import { maintenanceCanStart } from "./maintenance-policy.js";
import {
  backupHousekeepingCounts,
  backupHousekeepingSummarySchema,
} from "./backup-maintenance-policy.js";
import {
  runBackupObjectCleanup,
  type BackupCleanupPorts,
} from "./backup-object-cleanup-step.js";
/** One atomic metadata sweep followed by one independently verified object removal. */
export async function maintainBackups(
  ports: {
    housekeeping(request: unknown): Promise<unknown>;
    cleanup: BackupCleanupPorts;
  },
  effects: { now(): number; startedAt: number; signal: AbortSignal },
) {
  let counts = {
    expiredDownloads: 0,
    purgedRows: 0,
    retiredEntries: 0,
    discardedEntries: 0,
    closedGenerations: 0,
  };
  const canStart = () =>
    !effects.signal.aborted &&
    maintenanceCanStart(effects.now() - effects.startedAt);
  const summary = (
    state: "complete" | "skipped" | "interrupted",
    objects: string,
  ) => backupHousekeepingSummarySchema.parse({ state, ...counts, objects });
  if (!canStart()) return summary("skipped", "skipped");
  try {
    const request = { limitRows: 256 };
    const result = requireBackupHousekeeping(
      request,
      await interruptible(ports.housekeeping(request), effects.signal),
    );
    counts = backupHousekeepingCounts(result);
    if (!canStart()) return summary("complete", "skipped");
    const object = await runBackupObjectCleanup(ports.cleanup, effects.signal);
    return summary(
      object.state === "interrupted" ? "interrupted" : "complete",
      object.state,
    );
  } catch {
    // Lost acknowledgments do not prove rollback; a later scheduled invocation reconciles.
    return summary("interrupted", "skipped");
  }
}
