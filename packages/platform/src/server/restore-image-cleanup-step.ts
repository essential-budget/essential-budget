import { interruptible } from "../async-request.js";
import {
  restoreImageCleanupClaimSchema,
  restoreImageCleanupLeaseSchema,
  requireRestoreImageCleanupFinish,
  requireRestoreImageCleanupLease,
  type RestoreImageCleanupLease,
} from "@essential-budget/core/restore-image-cleanup";
export type RestoreImageCleanupPorts = {
  claim(): Promise<unknown>;
  remove(lease: RestoreImageCleanupLease): Promise<void>;
  finish(lease: RestoreImageCleanupLease, absent: boolean): Promise<unknown>;
  now(): number;
};
export async function runRestoreImageCleanup(
  ports: RestoreImageCleanupPorts,
  signal: AbortSignal,
) {
  try {
    if (signal.aborted) return { state: "interrupted" as const };
    const claim = restoreImageCleanupClaimSchema.parse(
      await interruptible(ports.claim(), signal),
    );
    if (claim.state !== "cleanup-claimed") return claim;
    const lease = restoreImageCleanupLeaseSchema.parse({
      objectId: claim.objectId,
      claimToken: claim.claimToken,
      claimFence: claim.claimFence,
      leaseExpiresAt: claim.leaseExpiresAt,
    });
    let absent = false;
    try {
      if (signal.aborted) return { state: "interrupted" as const };
      requireRestoreImageCleanupLease(lease, ports.now());
      await interruptible(ports.remove({ ...lease }), signal);
      absent = true;
    } catch {
      if (signal.aborted) return { state: "interrupted" as const };
    }
    if (signal.aborted) return { state: "interrupted" as const };
    requireRestoreImageCleanupLease(lease, ports.now());
    const reply = await interruptible(
      ports.finish({ ...lease }, absent),
      signal,
    );
    if (signal.aborted) return { state: "interrupted" as const };
    return requireRestoreImageCleanupFinish(lease, absent, reply);
  } catch {
    return { state: "interrupted" as const };
  }
}
