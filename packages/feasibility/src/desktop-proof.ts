import { z } from "zod";
import { runTokenSchema } from "./disposable-target.js";

export const desktopProofIdentitySchema = z.strictObject({
  schemaVersion: z.literal(1),
  runToken: runTokenSchema,
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  instanceId: z.string().regex(/^[1-9][0-9]{0,19}$/),
});
export type DesktopProofIdentity = z.infer<typeof desktopProofIdentitySchema>;

const proofSchema = z.strictObject({
  identity: desktopProofIdentitySchema,
  status: z.literal("passed"),
  interactive: z.literal(true),
  session: z.number().int().positive(),
  exitCode: z.literal(0),
});

/** Accept only a completed desktop proof for this exact VM and source archive. */
export function assertDesktopProof(
  observation: unknown,
  expected: DesktopProofIdentity,
): void {
  const identity = desktopProofIdentitySchema.parse(expected);
  const proof = proofSchema.parse(observation);
  if (
    proof.identity.runToken !== identity.runToken ||
    proof.identity.sourceSha256 !== identity.sourceSha256 ||
    proof.identity.instanceId !== identity.instanceId
  ) {
    throw new Error("Desktop proof identity mismatch; result refused");
  }
}
