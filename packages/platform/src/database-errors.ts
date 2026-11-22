import { z } from "zod";
import {
  uuidSchema,
  type DomainErrorCode,
} from "@essential-budget/core/primitives";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";

const contextSchema = z.strictObject({
  authority: z.enum(["user", "service"]),
  operation: z.enum(["read", "mutation"]),
  requestId: uuidSchema.optional(),
});
export type DatabaseErrorContext = z.infer<typeof contextSchema>;

// Both the native bridge and PostgREST expose SQLSTATE as code. Discard every
// other field, including constraint names, DETAIL, HINT and forged correlation.
const databaseErrorSchema = z.object({
  code: z.string().regex(/^[0-9A-Z]{5}$/),
  message: z.string(),
});
const applicationCodes = new Map<string, DomainErrorCode>([
  ["22003:EB_AMOUNT_OVERFLOW", "amount_overflow"],
  ["22003:EB_REVISION_OVERFLOW", "capability_unavailable"],
  ["22003:EB_VERSION_OVERFLOW", "capability_unavailable"],
  ["22023:EB_DUPLICATE_REQUEST_MISMATCH", "duplicate_request_mismatch"],
  ["22023:EB_FRACTIONAL_MINOR_UNITS", "invalid_input"],
  ["22023:EB_IMAGE_MISMATCH", "image_mismatch"],
  ["22023:EB_INVALID_DECIMAL", "invalid_input"],
  ["22023:EB_INVALID_IMAGE", "invalid_image"],
  ["22023:EB_INVALID_INPUT", "invalid_input"],
  ["22023:EB_INVALID_MONEY", "invalid_input"],
  ["22023:EB_INVALID_QUANTITY", "invalid_input"],
  ["22023:EB_INVALID_UUID_ENTROPY", "capability_unavailable"],
  ["22023:EB_INVALID_UUID_TIMESTAMP", "capability_unavailable"],
  ["22023:EB_OCCURRENCE_NOT_FOUND", "not_found"],
  ["22023:EB_QUANTITY_PRECISION", "excess_precision"],
  ["22023:EB_SEARCH_RESOURCE", "capability_unavailable"],
  ["22023:EB_SORT_PRECISION", "invalid_input"],
  ["22023:EB_UNSUPPORTED_CURRENCY", "unsupported_currency"],
  ["23503:EB_ACCOUNT_NOT_FOUND", "missing_reference"],
  ["23503:EB_BUDGET_NOT_FOUND", "missing_reference"],
  ["23503:EB_CATEGORY_NOT_FOUND", "missing_reference"],
  ["23503:EB_CATEGORY_PARENT_NOT_FOUND", "missing_reference"],
  ["23503:EB_DEPENDENCY_CONFLICT", "dependency_conflict"],
  ["23503:EB_FILE_UNAVAILABLE", "file_unavailable"],
  ["23503:EB_FLOW_NOT_FOUND", "missing_reference"],
  ["23503:EB_HISTORY_NOT_FOUND", "not_found"],
  ["23503:EB_OCCURRENCE_CLOSED", "dependency_conflict"],
  ["23503:EB_SCHEDULE_NOT_FOUND", "missing_reference"],
  ["23503:EB_TRANSACTION_NOT_FOUND", "not_found"],
  ["23505:EB_DUPLICATE_NAME", "duplicate_identity"],
  ["23514:EB_BUDGET_HAS_COOWNERS", "budget_has_coowners"],
  ["23514:EB_CATEGORY_CYCLE", "invalid_input"],
  ["23514:EB_CATEGORY_DEPTH", "invalid_input"],
  ["23514:EB_CATEGORY_TYPE_MISMATCH", "invalid_input"],
  ["23514:EB_CURRENCY_LOCKED", "dependency_conflict"],
  ["23514:EB_IDENTITY_ALREADY_PRESENT", "dependency_conflict"],
  ["23514:EB_IDENTITY_INCOMPLETE", "capability_unavailable"],
  ["23514:EB_IMMUTABLE_FILE", "immutable_file"],
  ["23514:EB_IMMUTABLE_IDENTITY", "invalid_input"],
  ["23514:EB_INACTIVE_MEMBER", "dependency_conflict"],
  ["23514:EB_INVALID_FIRST_OWNER", "invalid_input"],
  ["23514:EB_LAST_BUDGET_OWNER", "dependency_conflict"],
  ["23514:EB_LAST_INSTANCE_ADMINISTRATOR", "dependency_conflict"],
  ["23514:EB_LOCAL_IDENTITY_REQUIRES_ERASE", "dependency_conflict"],
  ["23514:EB_OWNER_ALREADY_PROVISIONED", "dependency_conflict"],
  ["23514:EB_RECEIPT_LINK_CYCLE", "invalid_input"],
  ["23514:EB_TRANSFER_ACCOUNT", "invalid_input"],
  ["23514:EB_TRANSFER_CATEGORY", "invalid_input"],
  ["42501:EB_DENIED", "denied"],
  ["42501:EB_MEMBERSHIP_REQUIRED", "membership_required"],
  ["42501:EB_SECRET_AUTHORIZATION", "denied"],
  ["42501:EB_TRANSACTION_PROTECTED", "denied"],
  ["42501:EB_UNAUTHENTICATED", "unauthenticated"],
  ["42501:EB_UNSAFE_LOCAL_ROLE", "capability_unavailable"],
  ["42501:EB_WRONG_IDENTITY_MODE", "capability_unavailable"],
  ["55000:EB_AUTH_RECONCILIATION_REQUIRED", "capability_unavailable"],
  ["55000:EB_HOSTED_AUTH_REQUIRED", "capability_unavailable"],
  ["55000:EB_JOB_KIND_UNAVAILABLE", "capability_unavailable"],
  ["22023:EB_RECOVERY_INVALID", "recovery_invalid"],
  ["55000:EB_RECOVERY_FAILED", "recovery_failed"],
  ["55000:EB_RECOVERY_REQUIRED", "recovery_required"],
  ["55000:EB_SAMPLE_BUDGET_EXISTS", "sample_budget_exists"],
  ["55000:EB_SECRET_LOGGING_UNSAFE", "capability_unavailable"],
  ["55000:EB_SECRET_UNAVAILABLE", "capability_unavailable"],
  ["55000:EB_VAULT_GRANTS_UNAVAILABLE", "capability_unavailable"],
  ["55000:EB_VAULT_UNAVAILABLE", "capability_unavailable"],
  ["P0001:EB_FILE_IN_USE", "file_in_use"],
  ["P0001:EB_FILE_UNAVAILABLE", "file_unavailable"],
  ["P0001:EB_IMAGE_UNVERIFIED", "image_unverified"],
  ["P0001:EB_SECRET_REQUIRED", "secret_required"],
  ["P0001:EB_UPLOAD_EXPIRED", "upload_expired"],
  ["P0001:EB_VERSION_CONFLICT", "version_conflict"],
]);
const standardCodes = new Map<string, DomainErrorCode>([
  ["40001", "retry_later"],
  ["40P01", "retry_later"],
  ["55P03", "retry_later"],
  ["57014", "retry_later"],
  ["22007", "invalid_date"],
  ["22008", "invalid_date"],
  ["22023", "invalid_input"],
  ["22P02", "invalid_input"],
  ["23502", "invalid_input"],
  ["23514", "invalid_input"],
  ["23503", "dependency_conflict"],
  ["23505", "duplicate_identity"],
]);

/** Use only for a database failure from the selected trusted adapter. */
export function databaseFailure(
  input: unknown,
  context: DatabaseErrorContext,
): PlatformError {
  const { authority, operation, requestId } = contextSchema.parse(context);
  const parsed = databaseErrorSchema.safeParse(input);
  if (!parsed.success)
    return platformError(
      operation === "mutation" ? "transport_outcome_unknown" : "retry_later",
      requestId,
    );
  const { code, message } = parsed.data;
  if (code.startsWith("08") || code === "40003")
    return platformError(
      operation === "mutation" ? "transport_outcome_unknown" : "retry_later",
      requestId,
    );
  // A service connection failure cannot establish that the person signed out.
  if (authority === "service" && (code === "42501" || code.startsWith("28")))
    return platformError("capability_unavailable", requestId);
  const known = applicationCodes.get(`${code}:${message}`);
  if (known) return platformError(known, requestId);
  if (code === "42501") return platformError("denied", requestId);
  return platformError(
    standardCodes.get(code) ?? "capability_unavailable",
    requestId,
  );
}

const transportContextSchema = z.strictObject({
  operation: z.enum(["read", "mutation"]),
  dispatched: z.boolean(),
  cancelled: z.boolean(),
  requestId: uuidSchema.optional(),
});
export type TransportErrorContext = z.infer<typeof transportContextSchema>;

/** A cancellation after dispatch does not prove that a write was rolled back. */
export function transportFailure(
  context: TransportErrorContext,
): PlatformError {
  const { operation, dispatched, cancelled, requestId } =
    transportContextSchema.parse(context);
  return platformError(
    operation === "mutation" && dispatched
      ? "transport_outcome_unknown"
      : cancelled
        ? "cancelled"
        : "retry_later",
    requestId,
  );
}
