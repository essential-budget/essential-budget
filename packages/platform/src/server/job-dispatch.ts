import {
  jobClaimResultSchema,
  jobRunResultSchema,
  jobYieldResultSchema,
  type JobRunRequest,
  type JobYieldRequest,
} from "@essential-budget/core/job-execution";
import {
  dispatchSummarySchema,
  dispatchShouldYield,
} from "./job-dispatch-policy.js";

import { interruptible } from "../async-request.js";

export type JobDispatchPorts = {
  claim(): Promise<unknown>;
  run(request: JobRunRequest): Promise<unknown>;
  yield(request: JobYieldRequest): Promise<unknown>;
};

/** SQL owns work selection and every durable outcome. The runtime only bounds one invocation. */
export async function dispatchJob(
  ports: JobDispatchPorts,
  effects: { now(): number; signal: AbortSignal; startedAt: number },
) {
  let batches = 0;
  let processed = 0;
  const summary = (state: string) =>
    dispatchSummarySchema.parse({ state, batches, processed });
  try {
    if (effects.signal.aborted) return summary("interrupted");
    const claim = jobClaimResultSchema.parse(
      await interruptible(ports.claim(), effects.signal),
    );
    if (claim.state !== "claimed") return summary(claim.state);
    const request = {
      jobId: claim.jobId,
      claimToken: claim.claimToken,
      claimFence: claim.claimFence,
    };
    for (;;) {
      if (effects.signal.aborted) return summary("interrupted");
      if (dispatchShouldYield(effects.now() - effects.startedAt, batches)) {
        return summary(
          jobYieldResultSchema.parse(
            await interruptible(ports.yield(request), effects.signal),
          ).state,
        );
      }
      const result = jobRunResultSchema.parse(
        await interruptible(
          ports.run({ ...request, batchSize: 200 }),
          effects.signal,
        ),
      );
      if (result.state !== "progress" && result.state !== "complete")
        return summary(result.state);
      batches++;
      processed += result.processed;
      if (result.state === "complete") return summary("complete");
    }
  } catch {
    // An unknown response is never grounds to replay this claim or page.
    return summary("interrupted");
  }
}
