import { z } from "zod";
import { changeEnvelopeSchema, resourceScopeSchema } from "./changes.js";
import { instantSchema, uuidSchema, versionSchema } from "./primitives.js";

const referenceSchema = z.strictObject({
  scope: resourceScopeSchema,
  revision: versionSchema,
  claimToken: uuidSchema,
  claimFence: versionSchema,
});
const reconcileSchema = z.strictObject({
  protocolVersion: z.literal(1),
  scope: resourceScopeSchema,
  reason: z.literal("queue-overflow"),
});
const messageSchema = z.discriminatedUnion("event", [
  z.strictObject({
    topic: z.string().max(128),
    private: z.literal(true),
    event: z.literal("change"),
    payload: changeEnvelopeSchema,
  }),
  z.strictObject({
    topic: z.string().max(128),
    private: z.literal(true),
    event: z.literal("reconcile"),
    payload: reconcileSchema,
  }),
]);
const claimedDeliverySchema = referenceSchema
  .extend({ message: messageSchema })
  .refine(
    (claim) =>
      claim.message.topic === `eb:v1:${claim.scope.kind}:${claim.scope.id}` &&
      claim.message.payload.scope.kind === claim.scope.kind &&
      claim.message.payload.scope.id === claim.scope.id &&
      (claim.message.event === "reconcile" ||
        claim.message.payload.changes.every(
          (change) => change.scopeRevision === claim.revision,
        )),
  );
function uniqueClaims(
  claims: readonly z.infer<typeof referenceSchema>[],
): boolean {
  return (
    new Set(
      claims.map(
        (claim) => `${claim.scope.kind}/${claim.scope.id}/${claim.revision}`,
      ),
    ).size === claims.length
  );
}
export const deliveryClaimRequestSchema = z.strictObject({});
export const deliveryClaimResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("idle") }),
  z.strictObject({
    state: z.literal("claimed"),
    leaseExpiresAt: instantSchema,
    claims: z.array(claimedDeliverySchema).min(1).max(4).refine(uniqueClaims),
  }),
]);
export const deliveryFinishRequestSchema = z.strictObject({
  claims: z.array(referenceSchema).min(1).max(4).refine(uniqueClaims),
  outcome: z.enum(["accepted", "retry"]),
});
export const deliveryFinishResultSchema = z
  .strictObject({
    accepted: z.number().int().min(0).max(4),
    retrying: z.number().int().min(0).max(4),
    leaseLost: z.number().int().min(0).max(4),
  })
  .refine((value) => {
    const count = value.accepted + value.retrying + value.leaseLost;
    return count >= 1 && count <= 4;
  });
export type DeliveryFinishRequest = z.infer<typeof deliveryFinishRequestSchema>;
