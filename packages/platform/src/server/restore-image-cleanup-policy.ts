import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  restoreImageCleanupRequestSchema,
  restoreImageCleanupLeaseSchema,
} from "@essential-budget/core/restore-image-cleanup";

const response = {
  kind: "worker" as const,
  status: 200 as const,
  format: "json" as const,
  maximum: 16384,
};
export function restoreImageCleanupRpcRequest(
  reference: string,
  input: unknown,
) {
  const parsed = restoreImageCleanupRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_portable_restore_image_cleanup`,
    method: "POST" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ request: parsed.data }),
    response: { ...response },
  };
}
export function restoreImageCleanupDeleteRequest(
  reference: string,
  input: unknown,
) {
  const parsed = restoreImageCleanupLeaseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/storage/v1/object/eb-images`,
    method: "DELETE" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ prefixes: [parsed.data.objectId] }),
    response: { ...response },
  };
}
export function restoreImageCleanupReadRequest(
  reference: string,
  input: unknown,
) {
  const parsed = restoreImageCleanupLeaseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/storage/v1/object/authenticated/eb-images/${parsed.data.objectId}`,
    method: "GET" as const,
    // A present object never proves absence, including any image MIME response.
    response: { kind: "storage-read" as const, maximum: 201 },
  };
}
