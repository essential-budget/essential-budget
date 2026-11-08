import { restoreHousekeepingSummarySchema } from "./restore-maintenance-policy.js";
import { backupHousekeepingSummarySchema } from "./backup-maintenance-policy.js";
import { maintenanceSummarySchema } from "./maintenance-policy.js";
import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { deliveryFinishResultSchema } from "@essential-budget/core/change-delivery";
import { dispatchSummarySchema } from "./job-dispatch-policy.js";

export function deliveryShouldStop(
  elapsedMs: number,
  batches: number,
): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs >= 25000 ||
    batches >= 8
  );
}
export function validateDeliveryFinish(
  expected: number,
  outcome: "accepted" | "retry",
  value: unknown,
) {
  const result = deliveryFinishResultSchema.parse(value);
  if (
    result.accepted + result.retrying + result.leaseLost !== expected ||
    (outcome === "accepted" ? result.retrying !== 0 : result.accepted !== 0)
  )
    throw new DomainError("transport_outcome_unknown");
  return result;
}
export const deliverySummarySchema = z.strictObject({
  state: z.enum(["idle", "bounded", "retrying", "lease-lost", "interrupted"]),
  batches: z.number().int().min(0).max(8),
  accepted: z.number().int().min(0).max(32),
});
export const workerSummarySchema = z.strictObject({
  protocolVersion: z.literal(4),
  job: dispatchSummarySchema,
  delivery: deliverySummarySchema,
  maintenance: maintenanceSummarySchema,
  backupMaintenance: backupHousekeepingSummarySchema,
  restoreMaintenance: restoreHousekeepingSummarySchema,
});
