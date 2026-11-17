import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import {
  provisioningIntentSchema,
  provisioningProjectIdentitySchema,
  matchesProvisioningProject,
} from "./hosted-provisioning-project.js";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "./hosted-provisioning-origin.js";

const emailSchema = z
  .email()
  .max(254)
  .refine((value) => value === value.trim().toLowerCase());
const intentSchema = z
  .strictObject({
    requestId: uuidSchema,
    originId: uuidSchema,
    originCreatedAt: instantSchema,
    setup: provisioningIntentSchema,
    project: provisioningProjectIdentitySchema,
    email: emailSchema,
  })
  .refine((value) => matchesProvisioningProject(value.setup, value.project))
  .readonly();
export type ProvisioningFirstOwnerIntent = z.infer<typeof intentSchema>;
const creationSchema = z.strictObject({
  requestId: uuidSchema,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  origin: z.unknown(),
  record: z.unknown(),
});
export function parseProvisioningFirstOwnerIntent(
  input: unknown,
): ProvisioningFirstOwnerIntent {
  const parsed = intentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
/** Correlation only. The protected remote journal must reserve the actual Auth identity. */
export function createProvisioningFirstOwnerIntent(
  input: unknown,
  buildId: string,
): ProvisioningFirstOwnerIntent {
  const parsed = creationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const record = provisioningOriginTarget(parsed.data.record),
    origin = provisioningMigrationOrigin(parsed.data.origin, record, buildId);
  return parseProvisioningFirstOwnerIntent({
    requestId: parsed.data.requestId,
    email: parsed.data.email,
    originId: origin.originId,
    originCreatedAt: origin.createdAt,
    setup: record.intent,
    project: record.project,
  });
}
const recordSchema = z
  .strictObject({
    format: z.literal(1),
    intent: intentSchema,
    instanceId: uuidSchema,
    dispatched: z.boolean(),
    userId: uuidSchema.refine((value) => value[14] === "4"),
    createdAt: instantSchema,
    provisionedAt: instantSchema.nullable(),
  })
  .refine((value) => value.provisionedAt === null || value.dispatched)
  .readonly();
export type ProvisioningFirstOwnerRecord = z.infer<typeof recordSchema>;
/** No password, credential digest or Auth response belongs in durable owner recovery. */
export function parseProvisioningFirstOwnerRecord(
  input: unknown,
): ProvisioningFirstOwnerRecord {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function requireProvisioningFirstOwnerOriginal(
  originInput: unknown,
  recordInput: unknown,
  intentInput: unknown,
  buildId: string,
): ProvisioningFirstOwnerIntent {
  const record = provisioningOriginTarget(recordInput),
    origin = provisioningMigrationOrigin(originInput, record, buildId),
    intent = parseProvisioningFirstOwnerIntent(intentInput);
  if (
    intent.originId !== origin.originId ||
    intent.originCreatedAt !== origin.createdAt ||
    JSON.stringify(intent.setup) !== JSON.stringify(record.intent) ||
    JSON.stringify(intent.project) !== JSON.stringify(record.project)
  )
    throw new DomainError("duplicate_request_mismatch");
  return intent;
}
export function requireProvisioningFirstOwnerIntent(
  recordInput: unknown,
  intentInput: unknown,
): ProvisioningFirstOwnerRecord {
  const record = parseProvisioningFirstOwnerRecord(recordInput),
    intent = parseProvisioningFirstOwnerIntent(intentInput);
  if (JSON.stringify(record.intent) !== JSON.stringify(intent))
    throw new DomainError("duplicate_request_mismatch");
  return record;
}
/** Immutable reservation and historical receipt survive stale recovery without granting current access. */
export function mergeProvisioningFirstOwnerRecords(
  leftInput: unknown,
  rightInput: unknown,
): ProvisioningFirstOwnerRecord {
  const left = parseProvisioningFirstOwnerRecord(leftInput),
    right = requireProvisioningFirstOwnerIntent(rightInput, left.intent);
  if (
    left.instanceId !== right.instanceId ||
    left.userId !== right.userId ||
    left.createdAt !== right.createdAt ||
    (left.provisionedAt !== null &&
      right.provisionedAt !== null &&
      left.provisionedAt !== right.provisionedAt)
  )
    throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningFirstOwnerRecord({
    ...left,
    dispatched: left.dispatched || right.dispatched,
    provisionedAt: left.provisionedAt ?? right.provisionedAt,
  });
}
/** A fresh protected commit must precede dispatch; a loaded marker is never a new permit. */
export function markProvisioningFirstOwnerDispatched(
  input: unknown,
): ProvisioningFirstOwnerRecord {
  const record = parseProvisioningFirstOwnerRecord(input);
  if (record.dispatched) throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningFirstOwnerRecord({ ...record, dispatched: true });
}
export function provisioningFirstOwnerAction(input: unknown) {
  const record = parseProvisioningFirstOwnerRecord(input);
  return record.provisionedAt !== null
    ? ("verify-access" as const)
    : record.dispatched
      ? ("reconcile-auth" as const)
      : ("claim-auth" as const);
}

/** Shared validated shape for protected setup history; passwords are excluded. */
export const provisioningFirstOwnerRecordSchema = recordSchema;

/** Shared result contract; none of these historical outcomes proves the current password works. */
export const provisioningFirstOwnerPasswordOutcomeSchema = z.enum([
  "accepted",
  "unchanged",
  "uncertain",
]);
export type ProvisioningFirstOwnerPasswordOutcome = z.infer<
  typeof provisioningFirstOwnerPasswordOutcomeSchema
>;
