import { z } from "zod";
import { DomainError } from "./primitives.js";
import { sessionContextSchema } from "./platform-context.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import { instanceAdmissionReceiptSchema } from "./instance-admission.js";
import {
  instanceAdmissionIntentSchema,
  matchesPublicInstanceAdmissionReceipt,
  parseInstanceAdmissionIntent,
} from "./instance-admission-recovery.js";

/** A confirmed historical receipt survives reload until current membership is established. */
const recordSchema = z
  .strictObject({
    version: z.literal(2),
    intent: instanceAdmissionIntentSchema,
    receipt: instanceAdmissionReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.receipt === null ||
      matchesPublicInstanceAdmissionReceipt(value.intent, value.receipt),
  );
const storedSchema = z.union([recordSchema, instanceAdmissionIntentSchema]);
export type InstanceAdmissionRecord = z.infer<typeof recordSchema>;

/** Version-1 originals remain readable without deleting or rewriting them during recovery. */
export function parseInstanceAdmissionRecord(input: unknown) {
  const parsed = storedSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const record =
    parsed.data.version === 1
      ? { version: 2 as const, intent: parsed.data, receipt: null }
      : parsed.data;
  return Object.freeze({
    version: record.version,
    intent: Object.freeze(record.intent),
    receipt: record.receipt === null ? null : Object.freeze(record.receipt),
  });
}

export function acceptedInstanceAdmissionRecord(
  intent: unknown,
  receipt: unknown,
) {
  const parsed = instanceAdmissionReceiptSchema.safeParse(receipt);
  if (!parsed.success) throw new DomainError("invalid_input");
  const record = parseInstanceAdmissionRecord({
    version: 2,
    intent,
    receipt: parsed.data,
  });
  return Object.freeze({ ...record, receipt: Object.freeze(parsed.data) });
}

export function sameInstanceAdmissionRecord(left: unknown, right: unknown) {
  try {
    return (
      JSON.stringify(parseInstanceAdmissionRecord(left)) ===
      JSON.stringify(parseInstanceAdmissionRecord(right))
    );
  } catch {
    return false;
  }
}

/** Reconcile recovery for the same scoped invitation before creating a fresh request. */
export function blocksFreshInstanceAdmission(
  intentInput: unknown,
  recordsInput: unknown,
) {
  const intent = parseInstanceAdmissionIntent(intentInput),
    records = z.array(storedSchema).safeParse(recordsInput);
  if (!records.success) throw new DomainError("invalid_input");
  return records.data.some((value) => {
    const prior = value.version === 1 ? value : value.intent;
    if (
      prior.projectReference !== intent.projectReference ||
      prior.connectionId !== intent.connectionId ||
      prior.invitationId !== intent.invitationId
    )
      return false;
    return intent.kind === "create-account"
      ? prior.kind === "create-account"
      : prior.kind === "existing-account" && prior.userId === intent.userId;
  });
}

/** The browser composition must supply its actual current bootstrap context, never a cached receipt. */
export function admissionMembershipMatches(
  recordInput: unknown,
  proofInput: unknown,
) {
  const record = recordSchema.safeParse(recordInput),
    proof = z
      .strictObject({
        projectReference: hostedConnectionSchema.shape.projectReference,
        context: sessionContextSchema,
      })
      .safeParse(proofInput);
  return (
    record.success &&
    proof.success &&
    record.data.receipt !== null &&
    proof.data.projectReference === record.data.intent.projectReference &&
    proof.data.context.mode === "hosted" &&
    proof.data.context.connectionId === record.data.intent.connectionId &&
    proof.data.context.instanceId === record.data.receipt.instanceId &&
    proof.data.context.userId === record.data.receipt.actorId
  );
}

/** Observable recovery metadata excludes both raw material and its digest. */
export function instanceAdmissionRecoverySummary(input: unknown) {
  const { intent } = parseInstanceAdmissionRecord(input);
  return Object.freeze({
    requestId: intent.requestId,
    invitationId: intent.invitationId,
    kind: intent.kind,
    ...(intent.kind === "create-account"
      ? { email: intent.email }
      : { userId: intent.userId }),
  });
}
