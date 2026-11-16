import { z } from "zod";
import {
  DomainError,
  domainErrorCodeSchema,
} from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import {
  instanceOwnerRecoveryCredentialSchema,
  parseInstanceOwnerRecoveryRequest,
  instanceOwnerRecoveryIntent,
  parseInstanceOwnerRecoveryLookupResult,
  matchesInstanceOwnerRecoveryLookup,
  parseInstanceOwnerRecoveryReceipt,
  matchesInstanceOwnerRecoveryReceipt,
} from "@essential-budget/core/instance-owner-recovery";
import { hostedServiceSecretKeySchema } from "./hosted-service-policy.js";
import { admissionFailure } from "./instance-admission-policy.js";

const projectReference = hostedConnectionSchema.shape.projectReference;
const configurationSchema = z
  .strictObject({
    projectReference,
    publishableKey: hostedConnectionSchema.shape.publishableKey,
    timeoutMs: z.number().int().min(1).max(10000).default(10000),
  })
  .readonly();
const environmentSchema = z.strictObject({
  url: z.string(),
  publishableKeys: z.string(),
});
const publicKeysSchema = z.object({
  default: hostedConnectionSchema.shape.publishableKey,
});
const operationSchema = z.enum(["project", "keys"]);
const projectSchema = z.object({ ref: projectReference, status: z.string() });
const keyListSchema = z.array(
  z.object({
    type: z.enum(["legacy", "publishable", "secret"]).nullish(),
    api_key: z.string().nullish(),
  }),
);

/** The recovery service has no configured deployment secret to substitute for live proof. */
export function ownerRecoveryConfiguration(input: unknown) {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

export function ownerRecoveryEnvironment(input: unknown) {
  try {
    const environment = environmentSchema.parse(input);
    if (!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(environment.url))
      throw new Error("origin");
    const keys = publicKeysSchema.parse(
      JSON.parse(environment.publishableKeys),
    );
    return ownerRecoveryConfiguration({
      projectReference: environment.url.slice(8, -12),
      publishableKey: keys.default,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}

export function requireOwnerManagementStatus(status: unknown): void {
  if (status === 200) return;
  if (status === 401 || status === 403) throw new DomainError("denied");
  if (
    status === 429 ||
    (typeof status === "number" &&
      Number.isInteger(status) &&
      status >= 500 &&
      status <= 599)
  )
    throw new DomainError("retry_later");
  throw new DomainError("capability_unavailable");
}

/** Effect exceptions are untrusted even if they carry a domain-error prototype. */
export function ownerRecoveryFailure(error: unknown) {
  const code = domainErrorCodeSchema.safeParse(
    error instanceof DomainError ? error.code : undefined,
  );
  return admissionFailure(
    new DomainError(code.success ? code.data : "transport_outcome_unknown"),
  );
}

/** Only these structured RPC descriptors may leave the Management proof boundary. */
export function ownerRecoveryDatabaseRequest(
  input: unknown,
  expectedProject: unknown,
) {
  const request = parseInstanceOwnerRecoveryRequest(input, expectedProject);
  if (request.command === "instance-owner-recovery.lookup")
    return Object.freeze({
      operation: "lookup" as const,
      request: Object.freeze({
        command: request.command,
        projectReference: request.projectReference,
        requestId: request.requestId,
        email: request.email,
      }),
    });
  return Object.freeze({
    operation:
      request.command === "instance-owner-recovery.issue"
        ? ("issue" as const)
        : ("read" as const),
    request: instanceOwnerRecoveryIntent(request, expectedProject),
  });
}

export function ownerRecoveryDatabaseResult(
  input: unknown,
  value: unknown,
  expectedProject: unknown,
) {
  const request = parseInstanceOwnerRecoveryRequest(input, expectedProject);
  try {
    if (request.command === "instance-owner-recovery.lookup") {
      const result = parseInstanceOwnerRecoveryLookupResult(value);
      if (!matchesInstanceOwnerRecoveryLookup(request, result))
        throw new Error("correlation");
      return result;
    }
    if (request.command === "instance-owner-recovery.read" && value === null)
      return null;
    const result = parseInstanceOwnerRecoveryReceipt(value);
    if (
      !matchesInstanceOwnerRecoveryReceipt(
        instanceOwnerRecoveryIntent(request, expectedProject),
        result,
      )
    )
      throw new Error("correlation");
    return result;
  } catch {
    throw new DomainError(
      request.command === "instance-owner-recovery.issue"
        ? "transport_outcome_unknown"
        : "retry_later",
    );
  }
}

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
