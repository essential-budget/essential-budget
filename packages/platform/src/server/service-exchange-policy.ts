import {
  imageMimeSchema,
  IMAGE_MAX_BYTES,
} from "@essential-budget/core/images";
import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { requireServiceJson } from "./hosted-service-policy.js";
import { hostedFunctionServiceSchema } from "@essential-budget/core/hosted-function-artifacts";
import { hostedFunctionRuntimePath } from "@essential-budget/core/hosted-function-runtime";

export const serviceResponsePolicySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("worker"),
    status: z.union([z.literal(200), z.literal(202)]),
    format: z.enum(["json", "empty"]),
    maximum: z
      .number()
      .int()
      .min(0)
      .max(6 * 1024 * 1024),
  }),
  z.strictObject({
    kind: z.literal("storage-read"),
    maximum: z.number().int().min(201).max(4195512),
  }),
  z.strictObject({ kind: z.literal("storage-write") }),
  z.strictObject({ kind: z.literal("user-authorization") }),
  z.strictObject({ kind: z.literal("auth-administration") }),
  z.strictObject({ kind: z.literal("auth-reset") }),
  z.strictObject({ kind: z.literal("auth-health") }),
  z.strictObject({ kind: z.literal("reset-database") }),
  z.strictObject({ kind: z.literal("admission-database") }),
  z.strictObject({ kind: z.literal("configuration-database") }),
  z.strictObject({ kind: z.literal("database-metrics") }),
  z.strictObject({
    kind: z.literal("function-runtime"),
    service: hostedFunctionServiceSchema,
    nonce: uuidSchema,
  }),
  z.strictObject({ kind: z.literal("image-read"), mimeType: imageMimeSchema }),
]);
export type ServiceResponsePolicy = z.infer<typeof serviceResponsePolicySchema>;

export function requireFunctionRuntimeDestination(
  reference: string,
  service: unknown,
  method: string,
  url: string,
): void {
  if (
    method !== "GET" ||
    url !== hostedFileOrigin(reference) + hostedFunctionRuntimePath(service)
  )
    throw new DomainError("invalid_input");
}

/** Admission can create a reserved account or read it; it never updates credentials. */
export function requireAdmissionAuthDestination(
  reference: string,
  method: string,
  url: string,
): void {
  const base = hostedFileOrigin(reference) + "/auth/v1/admin/users";
  if (method === "POST" && url === base) return;
  if (
    method === "GET" &&
    url.startsWith(base + "/") &&
    uuidSchema.safeParse(url.slice(base.length + 1)).success
  )
    return;
  throw new DomainError("invalid_input");
}

/** Reset writes and compatibility reads have distinct fixed routes and methods. */
export function requireResetAuthDestination(
  reference: string,
  kind: "auth-reset" | "auth-health",
  method: string,
  url: string,
): void {
  const origin = hostedFileOrigin(reference);
  if (
    kind === "auth-health" &&
    method === "GET" &&
    url === origin + "/auth/v1/health"
  )
    return;
  const base = origin + "/auth/v1/admin/users/";
  if (
    kind === "auth-reset" &&
    method === "PUT" &&
    url.startsWith(base) &&
    uuidSchema.safeParse(url.slice(base.length)).success
  )
    return;
  throw new DomainError("invalid_input");
}

/** Every privileged request stays on the configured project's canonical HTTPS origin. */
export function requireServiceDestination(
  reference: string,
  input: string,
): string {
  const origin = hostedFileOrigin(reference);
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new DomainError("invalid_input");
  }
  if (
    url.origin !== origin ||
    url.href !== input ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new DomainError("invalid_input");
  return input;
}
export function serviceResponsePlan(
  policy: ServiceResponsePolicy,
  status: number,
  contentType: string | null,
) {
  if (policy.kind === "function-runtime") {
    if (
      ![200, 400, 401, 403, 404, 405, 409, 429, 500, 502, 503, 504].includes(
        status,
      )
    )
      throw new DomainError("transport_outcome_unknown");
    requireServiceJson(contentType);
    return { maximum: 4096, format: "json" as const };
  }
  if (
    policy.kind === "auth-administration" ||
    policy.kind === "auth-reset" ||
    policy.kind === "auth-health" ||
    policy.kind === "reset-database" ||
    policy.kind === "admission-database" ||
    policy.kind === "configuration-database"
  ) {
    if (
      ![200, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504].includes(
        status,
      )
    )
      throw new DomainError("transport_outcome_unknown");
    requireServiceJson(contentType);
    return {
      maximum: policy.kind === "configuration-database" ? 32768 : 16384,
      format: "json" as const,
    };
  }
  if (policy.kind === "database-metrics") {
    if (
      status !== 200 ||
      contentType === null ||
      !/^text\/plain(?:;\s*(?:version=0\.0\.4|charset=utf-8)){0,2}$/i.test(
        contentType,
      )
    )
      throw new DomainError("transport_outcome_unknown");
    return { maximum: 2 * 1024 * 1024, format: "text" as const };
  }
  if (policy.kind === "user-authorization") {
    if (![200, 400, 401, 403, 429, 500, 502, 503, 504].includes(status))
      throw new DomainError("transport_outcome_unknown");
    requireServiceJson(contentType);
    return { maximum: 16384, format: "json" as const };
  }
  if (policy.kind === "worker") {
    if (status !== policy.status)
      throw new DomainError("transport_outcome_unknown");
    if (policy.format === "json") requireServiceJson(contentType);
    return { maximum: policy.maximum, format: policy.format };
  }
  if (policy.kind === "storage-read" && status === 200) {
    if (
      contentType === null ||
      !/^application\/octet-stream$/i.test(contentType)
    )
      throw new DomainError("transport_outcome_unknown");
    return { maximum: policy.maximum, format: "bytes" as const };
  }
  if (policy.kind === "image-read" && status === 200) {
    if (contentType === null || contentType.toLowerCase() !== policy.mimeType)
      throw new DomainError("transport_outcome_unknown");
    return { maximum: IMAGE_MAX_BYTES, format: "bytes" as const };
  }
  if (
    ((policy.kind === "storage-read" || policy.kind === "image-read") &&
      (status === 400 || status === 404)) ||
    (policy.kind === "storage-write" && status === 200)
  ) {
    requireServiceJson(contentType);
    return { maximum: 16384, format: "json" as const };
  }
  throw new DomainError("transport_outcome_unknown");
}
