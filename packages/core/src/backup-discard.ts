import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
export const backupDiscardRequestSchema = z.strictObject({
  generationId: uuidSchema,
  limitRows: countSchema.min(1).max(256),
});
export const backupDiscardResultSchema = z.union([
  z.strictObject({
    state: z.enum(["discard-unavailable", "discard-blocked"]),
  }),
  z.strictObject({
    state: z.literal("generation-unlinked"),
    generationId: uuidSchema,
  }),
  z.strictObject({
    state: z.literal("discard-progress"),
    generationId: uuidSchema,
    phase: z.enum(["staging", "data", "catalogs", "pins"]),
    removedCount: countSchema.min(1).max(256),
  }),
]);
/** Unlinked metadata does not establish physical Storage absence. */
export function requireBackupDiscard(request: unknown, reply: unknown) {
  const input = backupDiscardRequestSchema.safeParse(request),
    result = backupDiscardResultSchema.safeParse(reply);
  if (!input.success || !result.success) throw new DomainError("invalid_input");
  if (
    "generationId" in result.data &&
    (result.data.generationId !== input.data.generationId ||
      (result.data.state === "discard-progress" &&
        result.data.removedCount > input.data.limitRows))
  )
    throw new DomainError("invalid_input");
  return result.data;
}
