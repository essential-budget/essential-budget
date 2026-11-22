import { z } from "zod";
import { DomainError } from "./primitives.js";
import {
  matchesProvisioningProject,
  provisioningIntentSchema,
  provisioningProjectIdentitySchema,
} from "./hosted-provisioning-project.js";

const recordSchema = z
  .strictObject({
    format: z.literal(1),
    intent: provisioningIntentSchema,
    dispatched: z.boolean(),
    project: provisioningProjectIdentitySchema.nullable(),
  })
  .refine(
    (record) =>
      record.project === null ||
      (record.dispatched &&
        matchesProvisioningProject(record.intent, record.project)),
  )
  .readonly();
export type ProvisioningProjectRecord = z.infer<typeof recordSchema>;

/** Public progress carries no token, database password, service key or credential digest. */
export function parseProvisioningProjectRecord(
  input: unknown,
  expectedRunId?: string,
) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  if (expectedRunId !== undefined && parsed.data.intent.runId !== expectedRunId)
    throw new DomainError("invalid_input");
  return parsed.data;
}

/** Storage exceptions cannot expose native diagnostics or impersonate arbitrary product errors. */
export function provisioningStorageFailure(input: unknown) {
  return new DomainError(
    input instanceof DomainError &&
      [
        "invalid_input",
        "duplicate_request_mismatch",
        "not_found",
        "cancelled",
        "capability_unavailable",
      ].includes(input.code)
      ? input.code
      : "retry_later",
  );
}

/** Persist atomically before dispatch; a loaded dispatch marker permits reads only. */
export function markProvisioningProjectDispatched(input: unknown) {
  const record = parseProvisioningProjectRecord(input);
  if (record.dispatched) throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningProjectRecord({ ...record, dispatched: true });
}

/** Historical identity is not current Management authority or a database ownership proof. */
export function observeProvisioningProject(input: unknown, identity: unknown) {
  const record = parseProvisioningProjectRecord(input);
  const project = provisioningProjectIdentitySchema.safeParse(identity);
  if (!project.success) throw new DomainError("invalid_input");
  const observed = parseProvisioningProjectRecord({
    ...record,
    project: project.data,
  });
  return mergeProvisioningProjectRecords(record, observed);
}

/** Late prepared/dispatched observations never erase a known original project. */
export function mergeProvisioningProjectRecords(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseProvisioningProjectRecord(leftInput),
    right = parseProvisioningProjectRecord(rightInput);
  if (JSON.stringify(left.intent) !== JSON.stringify(right.intent))
    throw new DomainError("duplicate_request_mismatch");
  if (
    left.project !== null &&
    right.project !== null &&
    JSON.stringify(left.project) !== JSON.stringify(right.project)
  )
    throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningProjectRecord({
    ...left,
    dispatched: left.dispatched || right.dispatched,
    project: left.project ?? right.project,
  });
}

export function provisioningProjectRecoveryAction(input: unknown) {
  const record = parseProvisioningProjectRecord(input);
  if (record.project !== null) return "verify-original" as const;
  return record.dispatched
    ? ("find-original" as const)
    : ("claim-create" as const);
}
