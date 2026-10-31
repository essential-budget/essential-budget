import {
  createHostedWorkerPost,
  type WorkerHttpEffects,
} from "./hosted-worker-post.js";
import type { DeliveryDispatchPorts } from "./delivery-dispatch.js";

export function createHostedDeliveryTransport(
  input: unknown,
  effects: WorkerHttpEffects,
  signal: AbortSignal,
): DeliveryDispatchPorts {
  const post = createHostedWorkerPost(input, effects, signal);
  return {
    claim: () => post("delivery-claim", {}),
    publish: async (claim) => {
      await post("broadcast", claim);
    },
    finish: (request) => post("delivery-finish", request),
  };
}
