import { z } from "zod";
import { uuidSchema } from "./primitives.js";

export const notificationPermissionSchema = z.enum([
  "granted",
  "prompt",
  "denied",
  "unavailable",
]);
export type NotificationPermission = z.infer<
  typeof notificationPermissionSchema
>;
// The authorized stored notification owns content, recipient and language.
export const notificationDeliveryRequestSchema = z.strictObject({
  requestId: uuidSchema,
  notificationId: uuidSchema,
});
export type NotificationDeliveryRequest = z.infer<
  typeof notificationDeliveryRequestSchema
>;
// API acceptance does not assert that an operating system displayed a message.
export const notificationDeliveryResultSchema = z.strictObject({
  requestId: uuidSchema,
  state: z.enum(["accepted", "already-accepted", "skipped"]),
});
export type NotificationDeliveryResult = z.infer<
  typeof notificationDeliveryResultSchema
>;
