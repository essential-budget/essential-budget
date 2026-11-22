import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import { toISO } from "./dates.js";
import {
  provisioningIntentSchema,
  provisioningProjectIdentitySchema,
  matchesProvisioningProject,
} from "./hosted-provisioning-project.js";
import { parseProvisioningProjectRecord } from "./hosted-provisioning-recovery.js";

const originSchema = z
  .strictObject({
    format: z.literal(1),
    originId: uuidSchema,
    createdAt: instantSchema,
    intent: provisioningIntentSchema.nullable(),
    project: provisioningProjectIdentitySchema.nullable(),
  })
  .refine((value) =>
    value.intent === null
      ? value.project === null
      : value.project !== null &&
        matchesProvisioningProject(value.intent, value.project),
  )
  .readonly();
export type ProvisioningOrigin = z.infer<typeof originSchema>;
const wireSchema = z
  .array(
    z.strictObject({
      format: z.literal(1),
      origin_id: uuidSchema,
      created_at: z.iso.datetime({ offset: true }),
      intent: provisioningIntentSchema.nullable(),
      project: provisioningProjectIdentitySchema.nullable(),
    }),
  )
  .length(1);

/** Only a current authorized remote read can establish this observation; public JSON is not authority. */
export function parseProvisioningOrigin(input: unknown): ProvisioningOrigin {
  const parsed = wireSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const row = parsed.data[0]!;
  try {
    return originSchema.parse({
      format: row.format,
      originId: row.origin_id,
      createdAt: toISO(new Date(row.created_at)),
      intent: row.intent,
      project: row.project,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}

export function provisioningOriginTarget(input: unknown) {
  const record = parseProvisioningProjectRecord(input);
  if (!record.dispatched || record.project === null)
    throw new DomainError("invalid_input");
  return Object.freeze({ ...record, project: record.project });
}

/** A remote original can be claimed once or replayed exactly; it cannot be repurposed by another run/build. */
export function provisioningOriginClaimInput(
  originInput: unknown,
  recordInput: unknown,
) {
  const origin = originSchema.safeParse(originInput),
    record = provisioningOriginTarget(recordInput);
  if (!origin.success) throw new DomainError("invalid_input");
  if (
    origin.data.intent !== null &&
    (JSON.stringify(origin.data.intent) !== JSON.stringify(record.intent) ||
      JSON.stringify(origin.data.project) !== JSON.stringify(record.project))
  )
    throw new DomainError("duplicate_request_mismatch");
  return Object.freeze({ origin: origin.data, record });
}

export function requireProvisioningOriginClaim(
  originInput: unknown,
  recordInput: unknown,
  responseInput: unknown,
) {
  const expected = provisioningOriginClaimInput(originInput, recordInput),
    observed = parseProvisioningOrigin(responseInput);
  if (
    observed.originId !== expected.origin.originId ||
    observed.createdAt !== expected.origin.createdAt ||
    observed.intent === null ||
    JSON.stringify(observed.intent) !==
      JSON.stringify(expected.record.intent) ||
    JSON.stringify(observed.project) !== JSON.stringify(expected.record.project)
  )
    throw new DomainError("duplicate_request_mismatch");
  return observed;
}

/** Initial migration belongs to the already claimed creation build, never a later upgrade. */
export function provisioningMigrationOrigin(
  originInput: unknown,
  recordInput: unknown,
  buildId: string,
) {
  const { origin, record } = provisioningOriginClaimInput(
    originInput,
    recordInput,
  );
  if (origin.intent === null || record.intent.buildId !== buildId)
    throw new DomainError("duplicate_request_mismatch");
  return origin;
}
