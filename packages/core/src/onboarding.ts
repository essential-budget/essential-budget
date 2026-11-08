import { z } from "zod";
import { positionSchema, uuidSchema, versionSchema } from "./primitives.js";

/** Completing the introduction never creates or selects a budget. */
export const onboardingCommandSchema = z.strictObject({
  command: z.literal("onboarding.complete"),
  requestId: uuidSchema,
});
export const onboardingReceiptSchema = z.strictObject({
  requestId: uuidSchema,
  welcomeComplete: z.literal(true),
  settingsVersion: versionSchema,
  scopeRevision: positionSchema,
});
export type OnboardingCommand = z.infer<typeof onboardingCommandSchema>;
export type OnboardingReceipt = z.infer<typeof onboardingReceiptSchema>;

export function matchesOnboardingReceipt(
  input: unknown,
  output: unknown,
): boolean {
  const command = onboardingCommandSchema.safeParse(input);
  const receipt = onboardingReceiptSchema.safeParse(output);
  return (
    command.success &&
    receipt.success &&
    command.data.requestId === receipt.data.requestId
  );
}
