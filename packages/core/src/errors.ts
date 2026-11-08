import { z } from "zod";
import {
  DomainError,
  domainErrorCodeSchema,
  uuidSchema,
  type DomainErrorCode,
} from "./primitives.js";
import { UiError, uiErrorCodeSchema } from "./localization.js";

/** Eligibility for bounded retry, never an instruction to replay a request. */
export function errorRetryable(code: DomainErrorCode): boolean {
  return ["retry_later", "image_unverified", "file_in_use"].includes(code);
}

export const platformErrorSchema = z
  .strictObject({
    code: domainErrorCodeSchema,
    parameters: z.strictObject({}),
    retryable: z.boolean(),
    requestId: uuidSchema.optional(),
  })
  .refine((value) => value.retryable === errorRetryable(value.code));
export type PlatformError = z.infer<typeof platformErrorSchema>;

/** Correlation comes from the validated request, never database diagnostics. */
export function platformError(
  code: DomainErrorCode,
  requestId?: string,
): PlatformError {
  return platformErrorSchema.parse({
    code,
    parameters: {},
    retryable: errorRetryable(code),
    ...(requestId === undefined ? {} : { requestId }),
  });
}

/** Render catalog keys only; an arbitrary thrown message is never product copy. */
export function errorTranslationKey(
  input: unknown,
): DomainErrorCode | z.infer<typeof uiErrorCodeSchema> {
  if (input instanceof DomainError || input instanceof UiError) {
    const parsed = z
      .union([domainErrorCodeSchema, uiErrorCodeSchema])
      .safeParse(input.code);
    return parsed.success ? parsed.data : "unexpected";
  }
  const parsed = platformErrorSchema.safeParse(input);
  return parsed.success ? parsed.data.code : "unexpected";
}
