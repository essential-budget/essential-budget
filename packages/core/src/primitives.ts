import { z } from "zod";

export const domainErrorCodeSchema = z.enum([
  "unauthenticated",
  "denied",
  "capability_unavailable",
  "retry_later",
  "transport_outcome_unknown",
  "invalid_input",
  "not_found",
  "version_conflict",
  "duplicate_request_mismatch",
  "dependency_conflict",
  "budget_has_coowners",
  "cancelled",
  "membership_required",
  "sample_budget_exists",
  "recovery_required",
  "recovery_invalid",
  "recovery_memory",
  "recovery_storage",
  "recovery_failed",
  "backup_storage",
  "backup_capacity_unavailable",
  "secret_required",
  "invalid_image",
  "image_size",
  "upload_expired",
  "image_unverified",
  "image_mismatch",
  "file_unavailable",
  "file_in_use",
  "immutable_file",
  "unsupported_currency",
  "amount_overflow",
  "excess_precision",
  "invalid_date",
  "invalid_schedule",
  "missing_reference",
  "duplicate_identity",
]);
export type DomainErrorCode = z.infer<typeof domainErrorCodeSchema>;

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode) {
    super(code);
    this.name = "DomainError";
  }
}

export const minorUnitsSchema = z
  .number()
  .int()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
export const nonnegativeMinorUnitsSchema = minorUnitsSchema.nonnegative();
export const countSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const positionSchema = countSchema.positive();
export const versionSchema = countSchema.positive();
export const uuidSchema = z.uuid().regex(/^[0-9a-f-]+$/);
export const dateOnlySchema = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"));
export const instantSchema = z.iso
  .datetime({ precision: 3 })
  .refine((value) => !value.startsWith("0000-"));
export const decimalStringSchema = z
  .string()
  .max(80)
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/)
  .refine((value) => value !== "-0");
export const currencySchema = z
  .string()
  .refine((value) => Intl.supportedValuesOf("currency").includes(value), {
    message: "unsupported_currency",
  });
export type MinorUnits = z.infer<typeof minorUnitsSchema>;
export type DateOnly = z.infer<typeof dateOnlySchema>;
export type Instant = z.infer<typeof instantSchema>;
export type Currency = z.infer<typeof currencySchema>;

export function isValidUuid(
  value: unknown,
): value is z.infer<typeof uuidSchema> {
  return uuidSchema.safeParse(value).success;
}
export function areValidUuids(values: unknown): values is string[] {
  return z.array(uuidSchema).safeParse(values).success;
}

/** Parse a database integer before converting it to a JSON number. */
export function parseDatabaseInteger(value: string): number {
  if (!/^-?(?:0|[1-9]\d*)$/.test(value) || value.length > 17)
    throw new DomainError("invalid_input");
  return safeInteger(BigInt(value));
}
export function safeInteger(value: bigint): number {
  if (
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < -BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw new DomainError("amount_overflow");
  return Number(value);
}
export function sumMinorUnits(values: readonly number[]): number {
  let total = 0n;
  for (const value of values) total += BigInt(minorUnitsSchema.parse(value));
  return safeInteger(total);
}
