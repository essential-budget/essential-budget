import { restoreHousekeepingResultSchema } from "@essential-budget/core/restore-maintenance";
import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { restoreHousekeepingRequest } from "./restore-maintenance-policy.js";
export function createHostedRestoreMaintenance(
  input: unknown,
  effects: HostedServiceHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return {
    async housekeeping(request: unknown) {
      const response = await exchange.send(
        restoreHousekeepingRequest(exchange.projectReference, request),
      );
      if (signal.aborted) throw new DomainError("transport_outcome_unknown");
      return restoreHousekeepingResultSchema.parse(response.body);
    },
  };
}
