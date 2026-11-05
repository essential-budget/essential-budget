import { z } from "zod";
import { countSchema, uuidSchema, versionSchema } from "./primitives.js";

export const resourceScopeSchema = z.strictObject({
  kind: z.enum(["budget", "personal", "instance"]),
  id: uuidSchema,
});
export type ResourceScope = z.infer<typeof resourceScopeSchema>;

// Extend this allowlist when each corresponding producer/consumer is implemented.
export const changeEntityKindSchema = z.enum([
  "budget",
  "account",
  "category",
  "flow",
  "occurrence-change",
  "transaction",
  "history",
  "job",
  "recovery-key",
  "restore",
  "settings",
]);
export const changeHintSchema = z.strictObject({
  entityKind: changeEntityKindSchema,
  entityId: uuidSchema,
  operation: z.enum(["upsert", "delete", "invalidate"]),
  entityVersion: versionSchema,
  scopeRevision: versionSchema,
  requestId: uuidSchema.nullable(),
});
export type ChangeHint = z.infer<typeof changeHintSchema>;

// This bounds one delivery batch, never the number of financial entities.
export const changeEnvelopeSchema = z
  .strictObject({
    protocolVersion: z.literal(1),
    scope: resourceScopeSchema,
    changes: z.array(changeHintSchema).min(1).max(200),
  })
  .refine(
    (value) =>
      new Set(
        value.changes.map(
          (change) =>
            `${change.scopeRevision}/${change.entityKind}/${change.entityId}`,
        ),
      ).size === value.changes.length,
  );
export type ChangeEnvelope = z.infer<typeof changeEnvelopeSchema>;

export const subscriptionRequestSchema = z.strictObject({
  scope: resourceScopeSchema,
  afterRevision: countSchema,
});
export type SubscriptionRequest = z.infer<typeof subscriptionRequestSchema>;

export const reconciliationReasonSchema = z.enum([
  "initial",
  "reconnect",
  "foreground",
  "revision-gap",
  "queue-overflow",
  "unknown-protocol",
  "periodic",
]);
export type ReconciliationReason = z.infer<typeof reconciliationReasonSchema>;
