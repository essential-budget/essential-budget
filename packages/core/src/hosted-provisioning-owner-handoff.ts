import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { platformErrorSchema } from "./errors.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import { bootstrapSchema } from "./bootstrap.js";
import { provisioningOriginTarget } from "./hosted-provisioning-origin.js";
import {
  parseProvisioningFirstOwnerIntent,
  parseProvisioningFirstOwnerRecord,
  requireProvisioningFirstOwnerOriginal,
  provisioningFirstOwnerPasswordOutcomeSchema,
} from "./hosted-provisioning-first-owner.js";

/** Capture a deliberate choice before any setup effects; correlation alone grants no authority. */
export function requireProvisioningOwnerChoice(
  recordInput: unknown,
  intentInput: unknown,
  buildId: string,
) {
  const record = provisioningOriginTarget(recordInput),
    intent = parseProvisioningFirstOwnerIntent(intentInput);
  requireProvisioningFirstOwnerOriginal(
    {
      format: 1,
      originId: intent.originId,
      createdAt: intent.originCreatedAt,
      intent: intent.setup,
      project: intent.project,
    },
    record,
    intent,
    buildId,
  );
  return Object.freeze({ record, intent });
}
const handoffSchema = z
  .strictObject({
    format: z.literal(1),
    state: z.literal("sign-in-required"),
    connection: hostedConnectionSchema.readonly(),
    requestId: uuidSchema,
    instanceId: uuidSchema,
    userId: uuidSchema,
    email: z
      .email()
      .max(254)
      .refine((value) => value === value.trim().toLowerCase()),
    passwordOutcome: provisioningFirstOwnerPasswordOutcomeSchema,
  })
  .readonly();
export type ProvisioningOwnerHandoff = z.infer<typeof handoffSchema>;
export function parseProvisioningOwnerHandoff(
  input: unknown,
): ProvisioningOwnerHandoff {
  const parsed = handoffSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
/** Historical completion identifies the intended sign-in; it is never current access proof. */
export function provisioningOwnerHandoff(
  connectionInput: unknown,
  ownerInput: unknown,
  passwordOutcome: unknown,
): ProvisioningOwnerHandoff {
  const connection = hostedConnectionSchema.parse(connectionInput),
    owner = parseProvisioningFirstOwnerRecord(ownerInput);
  if (owner.provisionedAt === null) throw new DomainError("recovery_required");
  if (
    connection.id !== owner.intent.originId ||
    connection.projectReference !== owner.intent.project.reference ||
    connection.name !== owner.intent.setup.groupName
  )
    throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningOwnerHandoff({
    format: 1,
    state: "sign-in-required",
    connection,
    requestId: owner.intent.requestId,
    instanceId: owner.instanceId,
    userId: owner.userId,
    email: owner.intent.email,
    passwordOutcome,
  });
}
/**
 * The owner's password may be sent only to the handoff's own project, so the selected
 * connection must match exactly before any sign-in request is prepared.
 */
export function requireProvisioningOwnerConnection(
  handoffInput: unknown,
  connectionInput: unknown,
) {
  const handoff = parseProvisioningOwnerHandoff(handoffInput),
    connection = hostedConnectionSchema.parse(connectionInput);
  if (JSON.stringify(connection) !== JSON.stringify(handoff.connection))
    throw new DomainError("duplicate_request_mismatch");
  return Object.freeze({ handoff, connection: Object.freeze(connection) });
}
/** The caller must supply its actual fresh, lifetime-owned bootstrap; this helper performs no authentication. */
export function requireProvisioningOwnerAccess(
  handoffInput: unknown,
  connectionInput: unknown,
  bootstrapInput: unknown,
) {
  const { handoff, connection } = requireProvisioningOwnerConnection(
      handoffInput,
      connectionInput,
    ),
    parsed = bootstrapSchema.safeParse(bootstrapInput);
  if (!parsed.success || parsed.data.mode !== "hosted")
    throw new DomainError("capability_unavailable");
  const bootstrap = parsed.data,
    userId = bootstrap.state === "ready" ? bootstrap.user.id : bootstrap.userId;
  if (bootstrap.instanceId !== handoff.instanceId || userId !== handoff.userId)
    throw new DomainError("duplicate_request_mismatch");
  if (bootstrap.state !== "ready" || bootstrap.instanceRole !== "administrator")
    throw new DomainError("denied");
  return Object.freeze({
    connectionId: connection.id,
    projectReference: connection.projectReference,
    instanceId: bootstrap.instanceId,
    userId,
  });
}

/**
 * The one thing a guided setup screen offers after owner verification is refused.
 * Retryable refusals stay apart from removed access, which no retry can restore.
 */
export const provisioningOwnerRecoverySteps = [
  "sign-in",
  "retry",
  "mismatch",
  "access-removed",
  "unavailable",
] as const;
export type ProvisioningOwnerRecoveryStep =
  (typeof provisioningOwnerRecoverySteps)[number];
/**
 * `null` means the operation was superseded (cancelled), so nothing is shown.
 * An unrecognized failure is offered as a retry, never as lost access.
 */
export function provisioningOwnerRecoveryStep(
  failure: unknown,
): ProvisioningOwnerRecoveryStep | null {
  const parsed = platformErrorSchema.safeParse(failure);
  if (!parsed.success || parsed.data.retryable) return "retry";
  switch (parsed.data.code) {
    case "cancelled":
      return null;
    // No current session, or the password was refused: the owner signs in.
    case "unauthenticated":
      return "sign-in";
    // Another group is selected, or the session belongs to another account or instance.
    case "duplicate_request_mismatch":
      return "mismatch";
    // Membership or administration is absent now; historical completion does not restore it.
    case "denied":
      return "access-removed";
    default:
      return "unavailable";
  }
}
