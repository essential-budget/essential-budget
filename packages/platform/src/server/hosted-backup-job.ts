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
/** Internal scheduler step; an uncertain reply never authorizes a second effect. */
export function createHostedBackupJob(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return async (request: unknown) => {
    const parsed = backupJobRequestSchema.safeParse(request);
    if (!parsed.success) throw new DomainError("invalid_input");
    const reply = await exchange.send(
      backupJobRequest(exchange.projectReference, parsed.data),
    );
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    return requireBackupJob(parsed.data, reply.body);
  };
}
