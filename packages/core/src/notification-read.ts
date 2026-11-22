import { z } from "zod";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

export const NOTIFICATION_READ_BATCH_LIMIT = 100;

const targetSchema = z.strictObject({
  notificationId: uuidSchema,
  expectedVersion: versionSchema,
});
/** A bounded exact selection never acknowledges newly arrived or changed content. */
export const notificationReadCommandSchema = z.strictObject({
  command: z.literal("notification.mark-read"),
  requestId: uuidSchema,
  targets: z
    .array(targetSchema)
    .min(1)
    .max(NOTIFICATION_READ_BATCH_LIMIT)
    .refine(
      (targets) =>
        new Set(targets.map((target) => target.notificationId)).size ===
        targets.length,
    ),
});
const resultSchema = z
  .strictObject({
    notificationId: uuidSchema,
    readAt: instantSchema,
    version: versionSchema,
    changed: z.boolean(),
  })
  .refine((result) => !result.changed || result.version >= 2);
export const notificationReadReceiptSchema = z
  .strictObject({
    command: z.literal("notification.mark-read"),
    requestId: uuidSchema,
    actorId: uuidSchema,
    scopeRevision: versionSchema,
    changedCount: countSchema,
    results: z.array(resultSchema).min(1).max(NOTIFICATION_READ_BATCH_LIMIT),
  })
  .refine(
    (receipt) =>
      new Set(receipt.results.map((result) => result.notificationId)).size ===
        receipt.results.length &&
      receipt.changedCount ===
        receipt.results.filter((result) => result.changed).length,
  );
export type NotificationReadCommand = z.infer<
  typeof notificationReadCommandSchema
>;
export type NotificationReadReceipt = z.infer<
  typeof notificationReadReceiptSchema
>;

/** Committed history binds the original selection; it does not establish current state. */
export function matchesNotificationReadReceipt(
  input: unknown,
  output: unknown,
  actorInput: unknown,
): boolean {
  const command = notificationReadCommandSchema.safeParse(input);
  const receipt = notificationReadReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorInput);
  if (!command.success || !receipt.success || !actor.success) return false;
  return (
    receipt.data.actorId === actor.data &&
    receipt.data.requestId === command.data.requestId &&
    receipt.data.results.length === command.data.targets.length &&
    command.data.targets.every((target, index) => {
      const result = receipt.data.results[index]!;
      return (
        result.notificationId === target.notificationId &&
        result.version - target.expectedVersion === (result.changed ? 1 : 0)
      );
    })
  );
}
