import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { provisioningManagementQuery } from "./provisioning-management-policy.js";
import {
  provisioningUpgradeLeaseAcquire,
  provisioningUpgradeLeaseApply,
  provisioningUpgradeLeaseRead,
  provisioningUpgradeLeaseRelease,
  provisioningUpgradeLeaseRenew,
} from "./provisioning-upgrade-lease-sql.js";

const epochSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const termSchema = epochSchema.positive();
const instantSchema = z.iso.datetime({ offset: true });
/** A holder is a version 4 UUID the client chooses for one upgrade. */
export const provisioningUpgradeLeaseHolderSchema = z.uuid({ version: "v4" });
const holderSchema = provisioningUpgradeLeaseHolderSchema;

/** The term a client holds: the identifier it chose for one upgrade, and the epoch it was given. */
const provisioningUpgradeLeaseSchema = z
  .strictObject({ holder: holderSchema, epoch: termSchema })
  .readonly();

const replySchema = z.array(z.strictObject({ lease: z.unknown() })).length(1);
const acquiredSchema = z.strictObject({
  status: z.enum(["acquired", "held", "busy"]),
  epoch: termSchema,
  expiresAt: instantSchema,
});
const renewedSchema = z.union([
  z.strictObject({
    status: z.literal("renewed"),
    epoch: termSchema,
    expiresAt: instantSchema,
  }),
  z.strictObject({ status: z.literal("lost"), epoch: epochSchema }),
]);
const releasedSchema = z.strictObject({
  status: z.enum(["released", "lost"]),
  epoch: epochSchema,
});
const observedSchema = z.union([
  z.strictObject({ exists: z.literal(false), rows: z.null() }),
  z.strictObject({
    exists: z.literal(true),
    rows: z
      .tuple([
        z.union([
          z.strictObject({
            status: z.literal("free"),
            epoch: epochSchema,
            expiresAt: z.null(),
          }),
          z.strictObject({
            status: z.enum(["held", "expired"]),
            epoch: termSchema,
            expiresAt: instantSchema,
          }),
        ]),
      ])
      .readonly(),
  }),
]);

function reply<T>(input: unknown, schema: z.ZodType<T>): T {
  const wrapped = replySchema.safeParse(input);
  if (!wrapped.success) throw new DomainError("capability_unavailable");
  const parsed = schema.safeParse(wrapped.data[0]!.lease);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  return parsed.data;
}
function reference(input: unknown) {
  const parsed = hostedConnectionSchema.shape.projectReference.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
function holderOf(input: unknown) {
  const parsed = holderSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
function lease(input: unknown) {
  const parsed = provisioningUpgradeLeaseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
function bridge(
  projectReference: unknown,
  credential: unknown,
  commit: string,
  request: Readonly<Record<string, unknown>>,
) {
  return provisioningManagementQuery(reference(projectReference), credential, {
    query: provisioningUpgradeLeaseApply,
    parameters: [commit, JSON.stringify(request)],
    read_only: false,
  });
}

/** Build-owned SQL with only the holder and epoch as data; callers supply no SQL. */
export function provisioningUpgradeLeaseAcquireRequest(
  projectReference: unknown,
  holderInput: unknown,
  credential: unknown,
) {
  return bridge(projectReference, credential, provisioningUpgradeLeaseAcquire, {
    holder: holderOf(holderInput),
  });
}
export function provisioningUpgradeLeaseRenewRequest(
  projectReference: unknown,
  leaseInput: unknown,
  credential: unknown,
) {
  return bridge(
    projectReference,
    credential,
    provisioningUpgradeLeaseRenew,
    lease(leaseInput),
  );
}
export function provisioningUpgradeLeaseReleaseRequest(
  projectReference: unknown,
  leaseInput: unknown,
  credential: unknown,
) {
  return bridge(
    projectReference,
    credential,
    provisioningUpgradeLeaseRelease,
    lease(leaseInput),
  );
}
export function provisioningUpgradeLeaseReadRequest(
  projectReference: unknown,
  credential: unknown,
) {
  return provisioningManagementQuery(reference(projectReference), credential, {
    query: provisioningUpgradeLeaseRead,
    read_only: true,
  });
}

/** `acquired` and `held` give the caller its term; `busy` names only when the other term ends. */
export function provisioningUpgradeLeaseAcquired(
  input: unknown,
  holderInput: unknown,
) {
  const holder = holderOf(holderInput),
    parsed = reply(input, acquiredSchema);
  return Object.freeze({
    status: parsed.status,
    lease:
      parsed.status === "busy"
        ? null
        : Object.freeze({ holder, epoch: parsed.epoch }),
    expiresAt: parsed.expiresAt,
  });
}

/** A renewal keeps the term it was asked for; a lost term is never earlier than the one held. */
export function provisioningUpgradeLeaseRenewed(
  input: unknown,
  leaseInput: unknown,
) {
  const held = lease(leaseInput),
    parsed = reply(input, renewedSchema);
  if (
    parsed.status === "renewed"
      ? parsed.epoch !== held.epoch
      : parsed.epoch < held.epoch
  )
    throw new DomainError("capability_unavailable");
  return Object.freeze(
    parsed.status === "renewed"
      ? { status: parsed.status, lease: held, expiresAt: parsed.expiresAt }
      : { status: parsed.status, lease: null, expiresAt: null },
  );
}

/** A release reports its own term; a lost one reports a term no earlier than the one held. */
export function provisioningUpgradeLeaseReleased(
  input: unknown,
  leaseInput: unknown,
) {
  const held = lease(leaseInput),
    parsed = reply(input, releasedSchema);
  if (
    parsed.status === "released"
      ? parsed.epoch !== held.epoch
      : parsed.epoch < held.epoch
  )
    throw new DomainError("capability_unavailable");
  return Object.freeze({ status: parsed.status });
}

/** A group without the table cannot be leased by this build: `unavailable`, with no term. */
export function provisioningUpgradeLeaseObserved(input: unknown) {
  const parsed = reply(input, observedSchema);
  if (!parsed.exists)
    return Object.freeze({
      status: "unavailable" as const,
      epoch: null,
      expiresAt: null,
    });
  const [row] = parsed.rows;
  return Object.freeze({
    status: row.status,
    epoch: row.epoch,
    expiresAt: row.expiresAt,
  });
}
