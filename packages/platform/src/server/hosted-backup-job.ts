import {
  backupJobRequestSchema,
  requireBackupJob,
} from "@essential-budget/core/backup-job";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { backupJobRequest } from "./backup-job-policy.js";
import { createHostedCapacityReader } from "./hosted-capacity.js";
/** Internal scheduler step; an uncertain reply never authorizes a second effect. */
export function createHostedBackupJob(
  input: unknown,
  effects: HostedServiceHttpEffects & { wallNow(): number },
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  const readCapacity = createHostedCapacityReader(input, effects, signal);
  const post = async (request: unknown) => {
    const parsed = backupJobRequestSchema.safeParse(request);
    if (!parsed.success) throw new DomainError("invalid_input");
    const reply = await exchange.send(
      backupJobRequest(exchange.projectReference, parsed.data),
    );
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return requireBackupJob(parsed.data, reply.body);
  };
  return async (request: unknown) => {
    const parsed = backupJobRequestSchema.safeParse(request);
    if (!parsed.success) throw new DomainError("invalid_input");
    const claim = parsed.data;
    const result = await post(claim);
    if (result.state !== "backup-capacity") return result;
    let capacity: Awaited<ReturnType<typeof readCapacity>>;
    try {
      capacity = await readCapacity();
    } catch {
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return post({
        operation: "fail",
        jobId: claim.jobId,
        claimToken: claim.claimToken,
        claimFence: claim.claimFence,
        errorCode: "backup_capacity_unavailable",
      });
    }
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return post({
      operation: "start",
      jobId: claim.jobId,
      claimToken: claim.claimToken,
      claimFence: claim.claimFence,
      capacity,
    });
  };
}
