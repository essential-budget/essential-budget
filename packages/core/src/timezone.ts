import { z } from "zod";
import { positionSchema, uuidSchema, versionSchema } from "./primitives.js";

/** Retained account choices; existing imported zones are never rewritten implicitly. */
export const timezoneChoiceSchema = z.enum([
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "Europe/London",
  "Europe/Paris",
  "Asia/Tokyo",
  "Australia/Sydney",
]);
export const timezoneCommandSchema = z.strictObject({
  command: z.literal("timezone.set"),
  requestId: uuidSchema,
  expectedVersion: versionSchema,
  timezone: timezoneChoiceSchema,
});
export const timezoneReceiptSchema = z.strictObject({
  requestId: uuidSchema,
  userId: uuidSchema,
  timezone: timezoneChoiceSchema,
  settingsVersion: versionSchema,
  scopeRevision: positionSchema,
});
export type TimezoneChoice = z.infer<typeof timezoneChoiceSchema>;
export type TimezoneCommand = z.infer<typeof timezoneCommandSchema>;
export type TimezoneReceipt = z.infer<typeof timezoneReceiptSchema>;

/** Only this actor's exact requested choice and adjacent committed version confirm a save. */
export function matchesTimezoneReceipt(
  input: unknown,
  output: unknown,
  userId: string,
): boolean {
  const command = timezoneCommandSchema.safeParse(input);
  const receipt = timezoneReceiptSchema.safeParse(output);
  return (
    command.success &&
    receipt.success &&
    receipt.data.requestId === command.data.requestId &&
    receipt.data.userId === userId &&
    receipt.data.timezone === command.data.timezone &&
    receipt.data.settingsVersion >= command.data.expectedVersion &&
    receipt.data.settingsVersion - command.data.expectedVersion <= 1
  );
}
