import { DomainError } from "@essential-budget/core/primitives";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  hostedCapacityUrl,
  requireHostedDatabaseCapacity,
} from "./hosted-capacity-policy.js";

/** Current bounded provider observation using the existing own-project server key. */
export function createHostedCapacityReader(
  input: unknown,
  effects: HostedServiceHttpEffects & { wallNow(): number },
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return async () => {
    const reply = await exchange.send({
      url: hostedCapacityUrl(exchange.projectReference),
      method: "GET",
      response: { kind: "database-metrics" },
    });
    if (signal.aborted) throw new DomainError("transport_outcome_unknown");
    try {
      return requireHostedDatabaseCapacity(
        exchange.projectReference,
        reply.body,
        effects.wallNow(),
      );
    } catch {
      throw new DomainError("capability_unavailable");
    }
  };
}
