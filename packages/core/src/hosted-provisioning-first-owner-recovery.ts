import { z } from "zod";
import { DomainError, instantSchema } from "./primitives.js";
import {
  provisioningFirstOwnerRecordSchema,
  parseProvisioningFirstOwnerRecord,
  parseProvisioningFirstOwnerIntent,
  requireProvisioningFirstOwnerIntent,
  mergeProvisioningFirstOwnerRecords,
} from "./hosted-provisioning-first-owner.js";

const retiredSchema = z
  .strictObject({
    format: z.literal(1),
    owner: provisioningFirstOwnerRecordSchema,
    retiredAt: instantSchema,
  })
  .refine((value) => value.owner.provisionedAt === null)
  .readonly();
export type RetiredProvisioningFirstOwner = z.infer<typeof retiredSchema>;
export function parseRetiredProvisioningFirstOwner(
  input: unknown,
): RetiredProvisioningFirstOwner {
  const parsed = retiredSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
/** Explicit replacement starts a different immutable request within the same setup, never a marker reset. */
export function requireProvisioningFirstOwnerReplacement(
  previousInput: unknown,
  intentInput: unknown,
) {
  const previous = parseProvisioningFirstOwnerRecord(previousInput),
    intent = parseProvisioningFirstOwnerIntent(intentInput);
  if (previous.provisionedAt !== null)
    throw new DomainError("recovery_required");
  if (
    previous.intent.requestId === intent.requestId ||
    previous.intent.originId !== intent.originId ||
    previous.intent.originCreatedAt !== intent.originCreatedAt ||
    JSON.stringify(previous.intent.setup) !== JSON.stringify(intent.setup) ||
    JSON.stringify(previous.intent.project) !== JSON.stringify(intent.project)
  )
    throw new DomainError("duplicate_request_mismatch");
  return intent;
}
/** A retired record may contain newer observed history, but cannot erase caller-known history. */
export function requireRetiredProvisioningFirstOwner(
  previousInput: unknown,
  retiredInput: unknown,
) {
  const previous = parseProvisioningFirstOwnerRecord(previousInput),
    retired = parseRetiredProvisioningFirstOwner(retiredInput),
    merged = mergeProvisioningFirstOwnerRecords(previous, retired.owner);
  if (JSON.stringify(merged) !== JSON.stringify(retired.owner))
    throw new DomainError("duplicate_request_mismatch");
  return retired;
}
/** Committed replacement evidence reserves a different Auth ID; it never authorizes Auth dispatch itself. */
export function requireProvisioningFirstOwnerReplacementResult(
  previousInput: unknown,
  intentInput: unknown,
  retiredInput: unknown,
  currentInput: unknown,
) {
  const intent = requireProvisioningFirstOwnerReplacement(
      previousInput,
      intentInput,
    ),
    retired = requireRetiredProvisioningFirstOwner(previousInput, retiredInput),
    current = requireProvisioningFirstOwnerIntent(currentInput, intent);
  if (
    current.instanceId !== retired.owner.instanceId ||
    current.userId === retired.owner.userId
  )
    throw new DomainError("duplicate_request_mismatch");
  return Object.freeze({ retired, current });
}

/** A deliberate selection binds the whole immutable archive, including retirement time. */
export function requireExactRetiredProvisioningFirstOwner(
  expectedInput: unknown,
  observedInput: unknown,
) {
  const expected = parseRetiredProvisioningFirstOwner(expectedInput),
    observed = parseRetiredProvisioningFirstOwner(observedInput);
  if (JSON.stringify(expected) !== JSON.stringify(observed))
    throw new DomainError("duplicate_request_mismatch");
  return observed;
}
export function requireProvisioningFirstOwnerSelection(
  previousInput: unknown,
  selectedInput: unknown,
) {
  const previous = parseProvisioningFirstOwnerRecord(previousInput),
    selected = parseRetiredProvisioningFirstOwner(selectedInput);
  requireProvisioningFirstOwnerReplacement(previous, selected.owner.intent);
  if (!selected.owner.dispatched) throw new DomainError("recovery_required");
  if (
    previous.instanceId !== selected.owner.instanceId ||
    previous.userId === selected.owner.userId
  )
    throw new DomainError("duplicate_request_mismatch");
  return selected;
}
/** Completion preserves the selected archive and retires the superseded active reservation. */
export function requireProvisioningFirstOwnerSelectionResult(
  previousInput: unknown,
  selectedInput: unknown,
  retiredInput: unknown,
  observedSelectedInput: unknown,
  currentInput: unknown,
) {
  const selected = requireExactRetiredProvisioningFirstOwner(
      requireProvisioningFirstOwnerSelection(previousInput, selectedInput),
      observedSelectedInput,
    ),
    retired = requireRetiredProvisioningFirstOwner(previousInput, retiredInput),
    current = parseProvisioningFirstOwnerRecord(currentInput);
  mergeProvisioningFirstOwnerRecords(selected.owner, current);
  if (current.provisionedAt === null)
    throw new DomainError("recovery_required");
  return Object.freeze({ retired, selected, current });
}
