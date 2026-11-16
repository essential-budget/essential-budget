import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { instanceOwnerRecoveryCredentialSchema } from "@essential-budget/core/instance-owner-recovery";
import { hostedServiceSecretKeySchema } from "./hosted-service-policy.js";

const projectReference = hostedConnectionSchema.shape.projectReference;
const operationSchema = z.enum(["project", "keys"]);
const projectSchema = z.object({ ref: projectReference, status: z.string() });
const keyListSchema = z.array(
  z.object({
    type: z.enum(["legacy", "publishable", "secret"]).nullish(),
    api_key: z.string().nullish(),
  }),
);

/** Transient outbound descriptor. Effects must also refuse redirects and bound the response body. */
export function ownerManagementRead(input: unknown, operationInput: unknown) {
  const credential = instanceOwnerRecoveryCredentialSchema.safeParse(input),
    operation = operationSchema.safeParse(operationInput);
  if (!credential.success || !operation.success)
    throw new DomainError("invalid_input");
  return Object.freeze({
    url: `https://api.supabase.com/v1/projects/${credential.data.projectReference}${operation.data === "keys" ? "/api-keys?reveal=true" : ""}`,
    method: "GET" as const,
    headers: Object.freeze({
      Authorization: `Bearer ${credential.data.managementToken}`,
      Accept: "application/json",
      "Cache-Control": "no-store",
    }),
  });
}

/** A project read binds identity/readiness only; it never authorizes a recovery mutation. */
export function requireOwnerManagementProject(
  input: unknown,
  expectedProject: unknown,
): void {
  const expected = projectReference.safeParse(expectedProject);
  if (!expected.success) throw new DomainError("invalid_input");
  const project = projectSchema.safeParse(input);
  if (
    !project.success ||
    project.data.ref !== expected.data ||
    project.data.status !== "ACTIVE_HEALTHY"
  )
    throw new DomainError("capability_unavailable");
}

/** Modern elevated material stays server-side and must itself authenticate the scoped RPC. */
export function ownerManagementServiceKey(input: unknown): string {
  const parsed = keyListSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const candidate = parsed.data.find((entry) => entry.type === "secret");
  if (!candidate) throw new DomainError("denied");
  const key = hostedServiceSecretKeySchema.safeParse(candidate.api_key);
  if (!key.success) throw new DomainError("denied");
  return key.data;
}
