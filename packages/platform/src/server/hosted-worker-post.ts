import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import {
  workerPostRequest,
  type WorkerPostOperation,
} from "./worker-post-policy.js";
export type WorkerHttpEffects = HostedServiceHttpEffects;
export function createHostedWorkerPost(
  input: unknown,
  effects: WorkerHttpEffects,
  signal: AbortSignal,
) {
  const exchange = createHostedServiceExchange(input, effects, signal);
  return async (
    operation: WorkerPostOperation,
    input: unknown,
  ): Promise<unknown> => {
    const request = workerPostRequest(
      exchange.projectReference,
      operation,
      input,
    );
    const reply = await exchange.send({
      url: request.url,
      method: "POST",
      body: request.body,
      contentType: "application/json",
      response: {
        kind: "worker",
        status: request.status,
        maximum: request.responseBytes,
        format: request.format,
      },
    });
    return reply.body;
  };
}
