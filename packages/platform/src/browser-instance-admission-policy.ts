import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";

const stateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("signed-out") }),
  z.strictObject({
    status: z.literal("authenticated"),
    identity: z.strictObject({
      userId: uuidSchema,
      sessionId: uuidSchema,
      email: z.email().nullable(),
    }),
  }),
]);

/** Stable Auth identity only; checking, failed and malformed states cannot own admission. */
export function browserAdmissionIdentity(input: unknown) {
  const parsed = stateSchema.safeParse(input);
  if (!parsed.success) return null;
  return parsed.data.status === "signed-out"
    ? Object.freeze({ userId: null, sessionId: null })
    : Object.freeze({
        userId: parsed.data.identity.userId,
        sessionId: parsed.data.identity.sessionId,
      });
}
