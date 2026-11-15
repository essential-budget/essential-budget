import { z } from "zod";

export const INSTANCE_INVITATION_TOKEN_BYTES = 32;
export const instanceInvitationTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
/** Transient only. Shape validation does not prove randomness or digest correspondence. */
export const instanceInvitationTokenMaterialSchema = z.strictObject({
  token: instanceInvitationTokenSchema,
  tokenDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type InstanceInvitationTokenMaterial = z.infer<
  typeof instanceInvitationTokenMaterialSchema
>;
