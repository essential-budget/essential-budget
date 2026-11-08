import {
  createHostedWorkerPost,
  type WorkerHttpEffects,
} from "./hosted-worker-post.js";
import type { JobDispatchPorts } from "./job-dispatch.js";

export type JobHttpEffects = WorkerHttpEffects;
export function createHostedJobTransport(
  input: unknown,
  effects: JobHttpEffects,
  signal: AbortSignal,
): JobDispatchPorts {
  const post = createHostedWorkerPost(input, effects, signal);
  return {
    claim: () => post("job-claim", {}),
    run: (request) => post("job-run", request),
    yield: (request) => post("job-yield", request),
  };
}
