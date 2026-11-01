import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
export const backupRetirementRequestSchema = z.strictObject({
  generationId: uuidSchema,
  limitRows: countSchema.min(1).max(256),
});
export const backupRetirementResultSchema = z.union([
  z.strictObject({
    state: z.enum([
      "retirement-unavailable",
      "retirement-blocked",
      "staging-required",
    ]),
  }),
  z.strictObject({
    state: z.literal("generation-unlinked"),
    generationId: uuidSchema,
  }),
  z.strictObject({
    state: z.literal("retirement-progress"),
    generationId: uuidSchema,
    phase: z.enum(["data", "catalogs", "pins"]),
    removedCount: countSchema.min(1).max(256),
  }),
]);
/** Unlinked metadata does not establish physical Storage absence. */
export function requireBackupRetirement(request: unknown, reply: unknown) {
  const input = backupRetirementRequestSchema.safeParse(request),
    result = backupRetirementResultSchema.safeParse(reply);
  if (!input.success || !result.success) throw new DomainError("invalid_input");
  if (
    "generationId" in result.data &&
    (result.data.generationId !== input.data.generationId ||
      (result.data.state === "retirement-progress" &&
        result.data.removedCount > input.data.limitRows))
  )
    throw new DomainError("invalid_input");
  return result.data;
}
