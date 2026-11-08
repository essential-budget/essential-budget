import { z } from "zod";
export const restoreHousekeepingRequestSchema = z.strictObject({
  limitRows: z.literal(256),
});
export const restoreHousekeepingResultSchema = z.union([
  z.strictObject({ state: z.literal("idle"), removed: z.literal(0) }),
  z.strictObject({
    state: z.literal("absent"),
    removed: z.number().int().min(1).max(256),
  }),
  z.strictObject({ state: z.literal("discarding"), removed: z.literal(256) }),
]);
