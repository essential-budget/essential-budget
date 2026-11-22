import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import {
  instanceEnrollmentResultSchema,
  parseInstanceAdmissionRequest,
} from "@essential-budget/core/instance-admission";
import { databaseFailure } from "../database-errors.js";

const markerSchema = z.strictObject({
  requestId: uuidSchema,
  invitationId: uuidSchema,
  instanceId: uuidSchema,
});
const authUserSchema = z.object({
  id: uuidSchema,
  email: z.email().max(254),
  role: z.literal("authenticated"),
  email_confirmed_at: z.iso.datetime({ offset: true }),
  app_metadata: z.object({ essential_budget_enrollment: markerSchema }),
});
const authCodeSchema = z.union([
  z.object({ error_code: z.string() }),
  z.object({ code: z.string() }),
]);
function authCode(body: unknown): string | undefined {
  const parsed = authCodeSchema.safeParse(body);
  if (!parsed.success) return undefined;
  return "error_code" in parsed.data
    ? parsed.data.error_code
    : parsed.data.code;
}
/** Public SDK errors and raw Auth wire errors differ; never inspect message text. */
export function admissionAuthAbsent(status: number, body: unknown): boolean {
  return status === 404 && authCode(body) === "user_not_found";
}
export function matchesAdmissionAuth(
  enrollmentInput: unknown,
  userInput: unknown,
): boolean {
  const enrollment = instanceEnrollmentResultSchema.safeParse(enrollmentInput),
    user = authUserSchema.safeParse(userInput);
  return (
    enrollment.success &&
    user.success &&
    user.data.id === enrollment.data.userId &&
    user.data.email.toLowerCase() === enrollment.data.email &&
    user.data.app_metadata.essential_budget_enrollment.requestId ===
      enrollment.data.requestId &&
    user.data.app_metadata.essential_budget_enrollment.invitationId ===
      enrollment.data.invitationId &&
    user.data.app_metadata.essential_budget_enrollment.instanceId ===
      enrollment.data.instanceId
  );
}
/** Contains a transient password; send only to the fixed privileged Auth create endpoint. */
export function admissionAuthCreation(
  requestInput: unknown,
  enrollmentInput: unknown,
) {
  const request = parseInstanceAdmissionRequest(requestInput),
    parsed = instanceEnrollmentResultSchema.safeParse(enrollmentInput);
  if (
    request.kind !== "create-account" ||
    !parsed.success ||
    request.requestId !== parsed.data.requestId ||
    request.invitationId !== parsed.data.invitationId ||
    request.email !== parsed.data.email
  )
    throw new DomainError("invalid_input");
  const enrollment = parsed.data;
  return {
    id: enrollment.userId,
    email: enrollment.email,
    password: request.password,
    email_confirm: true,
    app_metadata: {
      essential_budget_enrollment: {
        requestId: enrollment.requestId,
        invitationId: enrollment.invitationId,
        instanceId: enrollment.instanceId,
      },
    },
  };
}
export function admissionAuthFailure(
  status: number,
  body: unknown,
): DomainError {
  if (status === 401 || status === 403)
    return new DomainError("capability_unavailable");
  if (status === 429) return new DomainError("retry_later");
  if (status === 400 || status === 422) {
    const code = authCode(body);
    if (code === "email_exists" || code === "user_already_exists")
      return new DomainError("duplicate_identity");
    if (
      code === "weak_password" ||
      code === "email_address_invalid" ||
      code === "validation_failed"
    )
      return new DomainError("invalid_input");
  }
  return new DomainError("transport_outcome_unknown");
}
const rpcFailureSchema = z.object({ code: z.string(), message: z.string() });
export function admissionDatabaseFailure(
  status: number,
  body: unknown,
): DomainError {
  const parsed = rpcFailureSchema.safeParse(body);
  if (status === 403 && parsed.success && parsed.data.code === "42501") {
    if (parsed.data.message === "EB_DENIED") return new DomainError("denied");
    if (parsed.data.message === "EB_UNAUTHENTICATED")
      return new DomainError("unauthenticated");
  }
  if (status === 401 || status === 403)
    return new DomainError("capability_unavailable");
  if (status === 429) return new DomainError("retry_later");
  if (status === 400 || status === 409)
    return new DomainError(
      databaseFailure(body, { authority: "service", operation: "mutation" })
        .code,
    );
  return new DomainError("transport_outcome_unknown");
}
/** Keep runtime/provider exceptions, request bodies and SQL detail out of the response. */
export function admissionFailure(error: unknown) {
  const code =
    error instanceof DomainError ? error.code : "transport_outcome_unknown";
  const status =
    code === "unauthenticated"
      ? 401
      : code === "denied"
        ? 403
        : code === "invalid_input"
          ? 400
          : [
                "duplicate_identity",
                "duplicate_request_mismatch",
                "version_conflict",
              ].includes(code)
            ? 409
            : 503;
  return { status, body: platformError(code) };
}
