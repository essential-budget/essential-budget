import {
  backupCleanupClaimSchema,
  backupCleanupLeaseSchema,
  requireBackupCleanupFinish,
  type BackupCleanupLease,
} from "@essential-budget/core/backup-object-cleanup";
import { interruptible } from "../async-request.js";
export type BackupCleanupPorts = {
  claim(): Promise<unknown>;
  remove(lease: BackupCleanupLease): Promise<void>;
  finish(lease: BackupCleanupLease, absent: boolean): Promise<unknown>;
};
/** One abandoned identity per invocation; absence schedules a later sweep instead of deleting the tombstone. */
export async function runBackupObjectCleanup(
  ports: BackupCleanupPorts,
  signal: AbortSignal,
) {
  try {
    if (signal.aborted) return { state: "interrupted" as const };
    const claim = backupCleanupClaimSchema.parse(
      await interruptible(ports.claim(), signal),
    );
    if (claim.state !== "cleanup-claimed") return claim;
    const lease = backupCleanupLeaseSchema.parse({
      generationId: claim.generationId,
      objectId: claim.objectId,
      claimToken: claim.claimToken,
      claimFence: claim.claimFence,
      leaseExpiresAt: claim.leaseExpiresAt,
    });
    let absent = false;
    try {
      await interruptible(ports.remove(lease), signal);
      absent = true;
    } catch {
      if (signal.aborted) return { state: "interrupted" as const };
    }
    if (signal.aborted) return { state: "interrupted" as const };
    return requireBackupCleanupFinish(
      lease,
      absent,
      await interruptible(ports.finish(lease, absent), signal),
    );
  } catch {
    return { state: "interrupted" as const };
  }
}
