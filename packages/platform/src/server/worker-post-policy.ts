import { changePruneRequestSchema } from "@essential-budget/core/change-cursor";
import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  deliveryClaimRequestSchema,
  deliveryClaimResultSchema,
  deliveryFinishRequestSchema,
} from "@essential-budget/core/change-delivery";
import {
  jobDispatchDestination,
  jobDispatchRequest,
} from "./job-dispatch-policy.js";

const operationSchema = z.enum([
  "job-claim",
  "job-run",
  "job-yield",
  "delivery-claim",
  "delivery-finish",
  "broadcast",
  "change-prune",
]);
export type WorkerPostOperation = z.infer<typeof operationSchema>;
const jobs = {
  "job-claim": "claim",
  "job-run": "run",
  "job-yield": "yield",
} as const;
export function workerPostRequest(
  reference: string,
  operation: WorkerPostOperation,
  input: unknown,
) {
  const selected = operationSchema.parse(operation);
  if (
    selected === "job-claim" ||
    selected === "job-run" ||
    selected === "job-yield"
  ) {
    return {
      url: jobDispatchDestination(reference, jobs[selected]),
      body: JSON.stringify(jobDispatchRequest(jobs[selected], input)),
      status: 200 as const,
      responseBytes: 16384,
      format: "json" as const,
    };
  }
  const origin = hostedFileOrigin(reference);
  if (selected === "change-prune")
    return {
      url: origin + "/rest/v1/rpc/fn_changes_prune",
      body: JSON.stringify({ request: changePruneRequestSchema.parse(input) }),
      status: 200 as const,
      responseBytes: 16384,
      format: "json" as const,
    };
  if (selected === "broadcast") {
    const batch = deliveryClaimResultSchema.parse(input);
    if (batch.state !== "claimed") throw new DomainError("invalid_input");
    const body = JSON.stringify({
      messages: batch.claims.map((claim) => claim.message),
    });
    // Four bounded identifier batches fit the transport ceiling; test the maximum encoded shape.
    return {
      url: origin + "/realtime/v1/api/broadcast",
      body,
      status: 202 as const,
      responseBytes: 0,
      format: "empty" as const,
    };
  }
  const claim = selected === "delivery-claim";
  const request = (
    claim ? deliveryClaimRequestSchema : deliveryFinishRequestSchema
  ).parse(input);
  return {
    url:
      origin +
      "/rest/v1/rpc/fn_change_delivery_" +
      (claim ? "claim" : "finish"),
    body: JSON.stringify({ request }),
    status: 200 as const,
    responseBytes: claim ? 262144 : 16384,
    format: "json" as const,
  };
}
