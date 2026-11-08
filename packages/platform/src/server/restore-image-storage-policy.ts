import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { restoreImageWorkSchema } from "@essential-budget/core/portable-restore-image";
const operationSchema = z.enum(["read", "upload"]);
export function restoreImageStorageRequest(
  reference: string,
  operation: "read" | "upload",
  input: unknown,
) {
  const parsed = restoreImageWorkSchema.safeParse(input),
    selected = operationSchema.safeParse(operation);
  if (!parsed.success || !selected.success)
    throw new DomainError("invalid_input");
  const origin = hostedFileOrigin(reference),
    work = parsed.data;
  return selected.data === "read"
    ? {
        url: `${origin}/storage/v1/object/authenticated/eb-images/${work.objectId}`,
        method: "GET" as const,
        response: {
          kind: "image-read" as const,
          mimeType: work.metadata.mimeType,
        },
      }
    : {
        url: `${origin}/storage/v1/object/eb-images/${work.objectId}`,
        method: "POST" as const,
        response: { kind: "storage-write" as const },
      };
}
const uploadReply = z.object({
  Key: z.string().max(60),
  Id: uuidSchema.optional(),
});
export function requireRestoreImageUploadReply(input: unknown, reply: unknown) {
  const work = restoreImageWorkSchema.safeParse(input),
    value = uploadReply.safeParse(reply);
  if (
    !work.success ||
    !value.success ||
    value.data.Key !== `eb-images/${work.data.objectId}`
  )
    throw new DomainError("transport_outcome_unknown");
}
