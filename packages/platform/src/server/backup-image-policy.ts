import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { backupImageWorkSchema } from "@essential-budget/core/backup-image-work";
export function backupImageReadRequest(reference: string, input: unknown) {
  const checked = backupImageWorkSchema.safeParse(input);
  if (!checked.success || checked.data.state !== "image-ready")
    throw new DomainError("invalid_input");
  const work = checked.data;
  return {
    url: `${hostedFileOrigin(reference)}/storage/v1/object/authenticated/eb-images/${work.objectId}`,
    method: "GET" as const,
    response: { kind: "image-read" as const, mimeType: work.metadata.mimeType },
  };
}
