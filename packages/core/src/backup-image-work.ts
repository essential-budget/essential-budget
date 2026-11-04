import { z } from "zod";
import { countSchema, uuidSchema, DomainError } from "./primitives.js";
import { imageMetadataSchema } from "./images.js";
export const backupImageWorkSchema = z.strictObject({
  state: z.enum(["image-ready", "image-verified"]),
  generationId: uuidSchema,
  objectId: uuidSchema,
  position: countSchema.positive(),
  metadata: imageMetadataSchema,
});
export type BackupImageWork = z.infer<typeof backupImageWorkSchema>;
export const backupImageResultSchema = z.union([
  backupImageWorkSchema,
  z.strictObject({
    state: z.literal("images-complete"),
    generationId: uuidSchema,
    imageCount: countSchema,
  }),
  z.strictObject({
    state: z.enum([
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "image-required",
    ]),
  }),
]);
export function requireBackupImageMetadata(
  input: unknown,
  expected: Pick<BackupImageWork, "metadata">,
) {
  const parsed = imageMetadataSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.mimeType !== expected.metadata.mimeType ||
    parsed.data.byteSize !== expected.metadata.byteSize ||
    parsed.data.sha256 !== expected.metadata.sha256 ||
    parsed.data.width !== expected.metadata.width ||
    parsed.data.height !== expected.metadata.height
  )
    throw new DomainError("invalid_image");
  return parsed.data;
}
export function requireBackupImageReceipt(
  input: unknown,
  expected: BackupImageWork,
) {
  const parsed = backupImageResultSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.state === "image-ready" ||
    parsed.data.state === "images-complete"
  )
    throw new DomainError("invalid_input");
  const reply = parsed.data;
  if (reply.state === "image-verified") {
    if (
      reply.generationId !== expected.generationId ||
      reply.objectId !== expected.objectId ||
      reply.position !== expected.position
    )
      throw new DomainError("invalid_input");
    requireBackupImageMetadata(reply.metadata, expected);
  }
  return reply;
}
