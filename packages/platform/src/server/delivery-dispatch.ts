import type { z } from "zod";
import {
  deliveryClaimResultSchema,
  type DeliveryFinishRequest,
} from "@essential-budget/core/change-delivery";
import { interruptible } from "../async-request.js";
import {
  deliveryShouldStop,
  deliverySummarySchema,
  validateDeliveryFinish,
} from "./delivery-dispatch-policy.js";

type DeliveryClaim = z.infer<typeof deliveryClaimResultSchema>;
export type DeliveryDispatchPorts = {
  claim(): Promise<unknown>;
  publish(claim: DeliveryClaim): Promise<void>;
  finish(request: DeliveryFinishRequest): Promise<unknown>;
};
export async function dispatchDelivery(
  ports: DeliveryDispatchPorts,
  effects: { now(): number; signal: AbortSignal; startedAt: number },
) {
  let batches = 0;
  let accepted = 0;
  const summary = (state: string) =>
    deliverySummarySchema.parse({ state, batches, accepted });
  try {
    for (;;) {
      if (effects.signal.aborted) return summary("interrupted");
      if (deliveryShouldStop(effects.now() - effects.startedAt, batches))
        return summary("bounded");
      const claim = deliveryClaimResultSchema.parse(
        await interruptible(ports.claim(), effects.signal),
      );
      if (claim.state === "idle") return summary("idle");
      batches++;
      let outcome: "accepted" | "retry" = "accepted";
      try {
        await interruptible(ports.publish(claim), effects.signal);
      } catch {
        // Hints may be repeated after an uncertain publication. No financial
        // mutation is repeated, and SQL owns this attempt's retry backoff.
        outcome = "retry";
      }
      if (effects.signal.aborted) return summary("interrupted");
      const result = validateDeliveryFinish(
        claim.claims.length,
        outcome,
        await interruptible(
          ports.finish({
            claims: claim.claims.map(
              ({ scope, revision, claimToken, claimFence }) => ({
                scope,
                revision,
                claimToken,
                claimFence,
              }),
            ),
            outcome,
          }),
          effects.signal,
        ),
      );
      accepted += result.accepted;
      if (result.leaseLost > 0) return summary("lease-lost");
      if (outcome === "retry") return summary("retrying");
    }
  } catch {
    // Never replay an unknown claim or finish response in this invocation.
    return summary("interrupted");
  }
}
