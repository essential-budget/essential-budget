import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  jobClaimRequestSchema,
  jobRunRequestSchema,
  jobYieldRequestSchema,
} from "@essential-budget/core/job-execution";

import { requireServiceKey } from "./hosted-service-policy.js";

const operationSchema = z.enum(["claim", "run", "yield"]);
export type JobDispatchOperation = z.infer<typeof operationSchema>;
export function jobDispatchDestination(
  reference: string,
  operation: unknown,
): string {
  const parsed = operationSchema.safeParse(operation);
  if (!parsed.success) throw new DomainError("invalid_input");
  return `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_job_${parsed.data}`;
}
export function jobDispatchRequest(
  operation: JobDispatchOperation,
  input: unknown,
) {
  const schema = {
    claim: jobClaimRequestSchema,
    run: jobRunRequestSchema,
    yield: jobYieldRequestSchema,
  }[operation];
  const result = schema.safeParse(input);
  if (!result.success) throw new DomainError("invalid_input");
  return { request: result.data };
}
export function dispatchShouldYield(
  elapsedMs: number,
  batches: number,
): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs >= 40000 ||
    batches >= 8
  );
}
export const dispatchSummarySchema = z.strictObject({
  state: z.enum([
    "idle",
    "settled",
    "complete",
    "yielded",
    "cancelled",
    "failed",
    "retry-wait",
    "lease-lost",
    "no-progress",
    "denied",
    "superseded",
    "interrupted",
  ]),
  batches: z.number().int().min(0).max(8),
  processed: z.number().int().min(0).max(1600),
});
export function jobServiceFailure(error: unknown): {
  status: number;
  body: { error: string };
} {
  const code =
    error instanceof DomainError ? error.code : "capability_unavailable";
  if (code === "unauthenticated") return { status: 401, body: { error: code } };
  if (code === "invalid_input") return { status: 400, body: { error: code } };
  return { status: 503, body: { error: "capability_unavailable" } };
}

/** Direct callers use the secret API key; scheduled callers use a protected standard header. */
export function requireJobServiceAuthorization(
  apiKey: string | null,
  authorization: string | null,
  configuration: { publishableKey: string; secretKey: string },
): void {
  let candidate = apiKey;
  if (apiKey === configuration.publishableKey) {
    candidate = null;
    if (authorization?.startsWith("Basic ") && authorization.length <= 1024) {
      const encoded = authorization.slice(6);
      try {
        const decoded = atob(encoded);
        const prefix = "eb-job-dispatch:";
        if (decoded.startsWith(prefix) && btoa(decoded) === encoded)
          candidate = decoded.slice(prefix.length);
      } catch {
        // Invalid encodings remain unauthenticated, with no decoder diagnostic.
      }
    }
  }
  requireServiceKey(candidate, configuration.secretKey);
}
