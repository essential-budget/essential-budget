import { z } from "zod";
import { databaseTextSchema } from "./entity-fields.js";
import { DomainError } from "./primitives.js";

/** Retained plain text; absent and empty values use presentation-layer fallbacks. */
export const systemNotificationSchema = z.strictObject({
  version: z.literal(1),
  title: databaseTextSchema.optional(),
  message: databaseTextSchema.optional(),
});
export type SystemNotification = z.infer<typeof systemNotificationSchema>;
export function requireSystemNotification(value: unknown): SystemNotification {
  const parsed = systemNotificationSchema.safeParse(value);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
