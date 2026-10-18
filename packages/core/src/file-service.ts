import { z } from "zod";
import { DomainError, domainErrorCodeSchema } from "./primitives.js";
import { imageObjectRequestSchema } from "./files.js";

export const imageServiceRequestSchema = imageObjectRequestSchema.extend({
  operation: z.enum(["confirm", "read"]),
});
export type ImageServiceRequest = z.infer<typeof imageServiceRequestSchema>;
export const imageCleanupResultSchema = z
  .strictObject({
    claimed: z.number().int().min(0).max(20),
    removed: z.number().int().min(0).max(20),
    retrying: z.number().int().min(0).max(20),
  })
  .refine((value) => value.removed + value.retrying <= value.claimed);
export const fileServiceErrorSchema = z.strictObject({
  code: domainErrorCodeSchema,
  parameters: z.strictObject({}),
  retryable: z.boolean(),
});
export type FileServiceError = z.infer<typeof fileServiceErrorSchema>;

export function imageServiceRequest(input: unknown): ImageServiceRequest {
  const parsed = imageServiceRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function fileServiceFailure(error: unknown): {
  status: number;
  body: FileServiceError;
} {
  const parsed = domainErrorCodeSchema.safeParse(
    error instanceof DomainError ? error.code : null,
  );
  const code = parsed.success ? parsed.data : "retry_later";
  const status =
    code === "unauthenticated"
      ? 401
      : code === "denied"
        ? 403
        : code === "image_size"
          ? 413
          : [
                "capability_unavailable",
                "retry_later",
                "transport_outcome_unknown",
              ].includes(code)
            ? 503
            : 400;
  return {
    status,
    body: {
      code,
      parameters: {},
      retryable: [
        "retry_later",
        "transport_outcome_unknown",
        "image_unverified",
        "file_in_use",
      ].includes(code),
    },
  };
}
