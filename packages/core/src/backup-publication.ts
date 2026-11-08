import { z } from "zod";
import { uuidSchema } from "./primitives.js";
import { backupCipherReferenceSchema } from "./backup-object.js";
export const backupPublicationResultSchema = z.union([
  z
    .strictObject({
      state: z.literal("generation-published"),
      generationId: uuidSchema,
      previousGenerationId: uuidSchema.nullable(),
      root: backupCipherReferenceSchema.omit({ generationId: true }),
    })
    .refine((value) => value.generationId !== value.previousGenerationId),
  z
    .strictObject({
      state: z.literal("generation-superseded"),
      generationId: uuidSchema,
      currentGenerationId: uuidSchema,
    })
    .refine((value) => value.generationId !== value.currentGenerationId),
  z.strictObject({
    state: z.enum([
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "data-required",
      "catalog-required",
      "image-required",
    ]),
  }),
]);
export type BackupPublicationResult = z.infer<
  typeof backupPublicationResultSchema
>;
