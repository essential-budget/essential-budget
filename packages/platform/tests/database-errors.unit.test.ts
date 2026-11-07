import { describe, expect, it } from "vitest";
import { databaseFailure, transportFailure } from "../src/database-errors.js";

const requestId = "00000000-0000-4000-8000-000000000001";
const context = {
  authority: "user",
  operation: "mutation",
  requestId,
} as const;

describe("sanitized database and transport failures", () => {
  it.each([
    ["22023", "EB_RECOVERY_INVALID", "recovery_invalid"],
    ["55000", "EB_RECOVERY_FAILED", "recovery_failed"],
    ["22003", "EB_AMOUNT_OVERFLOW", "amount_overflow"],
    ["22003", "EB_VERSION_OVERFLOW", "capability_unavailable"],
    ["22003", "EB_REVISION_OVERFLOW", "capability_unavailable"],
    ["22023", "EB_DUPLICATE_REQUEST_MISMATCH", "duplicate_request_mismatch"],
    ["22023", "EB_UNSUPPORTED_CURRENCY", "unsupported_currency"],
    ["22023", "EB_IMAGE_MISMATCH", "image_mismatch"],
    ["22023", "EB_INVALID_IMAGE", "invalid_image"],
    ["22023", "EB_OCCURRENCE_NOT_FOUND", "not_found"],
    ["22023", "EB_QUANTITY_PRECISION", "excess_precision"],
    ["23503", "EB_DEPENDENCY_CONFLICT", "dependency_conflict"],
    ["23514", "EB_BUDGET_HAS_COOWNERS", "budget_has_coowners"],
    ["23503", "EB_OCCURRENCE_CLOSED", "dependency_conflict"],
    ["23503", "EB_FILE_UNAVAILABLE", "file_unavailable"],
    ["23503", "EB_HISTORY_NOT_FOUND", "not_found"],
    ["23503", "EB_TRANSACTION_NOT_FOUND", "not_found"],
    ["23505", "EB_DUPLICATE_NAME", "duplicate_identity"],
    ["23514", "EB_IMMUTABLE_FILE", "immutable_file"],
    ["23514", "EB_IDENTITY_INCOMPLETE", "capability_unavailable"],
    ["42501", "EB_DENIED", "denied"],
    ["42501", "EB_SECRET_AUTHORIZATION", "denied"],
    ["42501", "EB_TRANSACTION_PROTECTED", "denied"],
    ["42501", "EB_UNAUTHENTICATED", "unauthenticated"],
    ["42501", "EB_MEMBERSHIP_REQUIRED", "membership_required"],
    ["42501", "EB_UNSAFE_LOCAL_ROLE", "capability_unavailable"],
    ["42501", "EB_WRONG_IDENTITY_MODE", "capability_unavailable"],
    ["55000", "EB_RECOVERY_REQUIRED", "recovery_required"],
    ["55000", "EB_SAMPLE_BUDGET_EXISTS", "sample_budget_exists"],
    ["55000", "EB_JOB_KIND_UNAVAILABLE", "capability_unavailable"],
    ["P0001", "EB_SECRET_REQUIRED", "secret_required"],
    ["P0001", "EB_VERSION_CONFLICT", "version_conflict"],
    ["P0001", "EB_UPLOAD_EXPIRED", "upload_expired"],
    ["P0001", "EB_FILE_UNAVAILABLE", "file_unavailable"],
  ])("maps %s/%s without returning diagnostics", (code, message, expected) => {
    const raw = Object.freeze({
      code,
      message,
      details: "private",
      hint: "private",
      constraint: "private",
      requestId: "forged",
    });
    expect(databaseFailure(raw, context)).toEqual({
      code: expected,
      parameters: {},
      retryable: false,
      requestId,
    });
  });
  it("maps all reviewed validation, reference, setup and dependency codes", () => {
    for (const [state, expected, messages] of [
      [
        "22023",
        "invalid_input",
        [
          "FRACTIONAL_MINOR_UNITS",
          "INVALID_DECIMAL",
          "INVALID_INPUT",
          "INVALID_MONEY",
          "INVALID_QUANTITY",
          "SORT_PRECISION",
        ],
      ],
      [
        "22023",
        "capability_unavailable",
        ["INVALID_UUID_ENTROPY", "INVALID_UUID_TIMESTAMP", "SEARCH_RESOURCE"],
      ],
      [
        "23503",
        "missing_reference",
        [
          "ACCOUNT_NOT_FOUND",
          "BUDGET_NOT_FOUND",
          "CATEGORY_NOT_FOUND",
          "FLOW_NOT_FOUND",
          "CATEGORY_PARENT_NOT_FOUND",
          "SCHEDULE_NOT_FOUND",
        ],
      ],
      [
        "23514",
        "invalid_input",
        [
          "CATEGORY_CYCLE",
          "CATEGORY_DEPTH",
          "CATEGORY_TYPE_MISMATCH",
          "IMMUTABLE_IDENTITY",
          "INVALID_FIRST_OWNER",
          "RECEIPT_LINK_CYCLE",
          "TRANSFER_ACCOUNT",
          "TRANSFER_CATEGORY",
        ],
      ],
      [
        "23514",
        "dependency_conflict",
        [
          "CURRENCY_LOCKED",
          "IDENTITY_ALREADY_PRESENT",
          "INACTIVE_MEMBER",
          "LAST_BUDGET_OWNER",
          "LAST_INSTANCE_ADMINISTRATOR",
          "LOCAL_IDENTITY_REQUIRES_ERASE",
          "OWNER_ALREADY_PROVISIONED",
        ],
      ],
      [
        "55000",
        "capability_unavailable",
        [
          "AUTH_RECONCILIATION_REQUIRED",
          "HOSTED_AUTH_REQUIRED",
          "SECRET_LOGGING_UNSAFE",
          "SECRET_UNAVAILABLE",
          "VAULT_GRANTS_UNAVAILABLE",
          "VAULT_UNAVAILABLE",
        ],
      ],
    ] as const)
      for (const message of messages)
        expect(
          databaseFailure({ code: state, message: `EB_${message}` }, context)
            .code,
        ).toBe(expected);
  });
  it("classifies rolled-back SQL failures by exact SQLSTATE independently of localized text", () => {
    for (const [code, expected] of [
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
      ["42501", "denied"],
      ["22003", "capability_unavailable"],
      ["XX000", "capability_unavailable"],
      ["28P01", "capability_unavailable"],
    ])
      for (const message of [
        "private diagnostic",
        "mensaje privado",
        "EB_VERSION_CONFLICT",
        "__proto__",
      ])
        expect(databaseFailure({ code, message }, context).code).toBe(expected);
    for (const message of ["EB_IMAGE_UNVERIFIED", "EB_FILE_IN_USE"])
      expect(
        databaseFailure({ code: "P0001", message }, context).retryable,
      ).toBe(true);
  });
  it("does not turn a trusted service credential failure into a user sign-out", () => {
    for (const code of ["42501", "28P01", "28000"])
      expect(
        databaseFailure(
          { code, message: "EB_UNAUTHENTICATED" },
          { ...context, authority: "service" },
        ).code,
      ).toBe("capability_unavailable");
    expect(
      databaseFailure(
        { code: "22023", message: "EB_INVALID_INPUT" },
        { ...context, authority: "service" },
      ).code,
    ).toBe("invalid_input");
  });
  it("preserves uncertainty on lost, malformed and ambiguous mutation replies", () => {
    for (const body of [
      null,
      {},
      new Error("private"),
      { code: 500, message: "private" },
      { code: "p0001", message: "EB_VERSION_CONFLICT" },
      { code: "P0001", message: 1 },
      { code: "08006", message: "private" },
      { code: "40003", message: "private" },
    ]) {
      expect(databaseFailure(body, context)).toEqual({
        code: "transport_outcome_unknown",
        parameters: {},
        retryable: false,
        requestId,
      });
      expect(
        databaseFailure(body, { authority: "user", operation: "read" }),
      ).toEqual({ code: "retry_later", parameters: {}, retryable: true });
    }
    expect(
      databaseFailure(
        { code: "P0001", message: "EB_VERSION_CONFLICT\nprivate" },
        context,
      ).code,
    ).toBe("capability_unavailable");
    expect(() =>
      databaseFailure(null, { ...context, requestId: "private" }),
    ).toThrow();
  });
  it("reconciles a dispatched write even when the user cancels", () => {
    for (const operation of ["read", "mutation"] as const)
      for (const dispatched of [false, true])
        for (const cancelled of [false, true]) {
          const uncertain = operation === "mutation" && dispatched;
          expect(
            transportFailure({ operation, dispatched, cancelled, requestId }),
          ).toEqual({
            code: uncertain
              ? "transport_outcome_unknown"
              : cancelled
                ? "cancelled"
                : "retry_later",
            parameters: {},
            retryable: !uncertain && !cancelled,
            requestId,
          });
        }
    expect(
      transportFailure({
        operation: "read",
        dispatched: false,
        cancelled: false,
      }),
    ).not.toHaveProperty("requestId");
    expect(() =>
      transportFailure({
        operation: "read",
        dispatched: false,
        cancelled: false,
        requestId: "private",
      }),
    ).toThrow();
  });
});
