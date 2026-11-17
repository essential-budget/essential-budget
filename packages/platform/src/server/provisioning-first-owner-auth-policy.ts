import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { passwordSignInSchema } from "@essential-budget/core/hosted-connection";
import {
  parseProvisioningFirstOwnerRecord,
  provisioningFirstOwnerPasswordOutcomeSchema as passwordOutcomeSchema,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import { admissionAuthFailure } from "./instance-admission-policy.js";

const markerSchema = z.strictObject({
  requestId: uuidSchema,
  originId: uuidSchema,
  instanceId: uuidSchema,
});
const authUserSchema = z.object({
  id: uuidSchema,
  email: z.email().max(254),
  role: z.literal("authenticated"),
  email_confirmed_at: z.iso.datetime({ offset: true }),
  app_metadata: z.object({ essential_budget_setup_owner: markerSchema }),
});
export type { ProvisioningFirstOwnerPasswordOutcome } from "@essential-budget/core/hosted-provisioning-first-owner";

/** Capture transient input before a claim; provider strength policy can still refuse it. */
export function provisioningFirstOwnerPassword(input: unknown) {
  if (input === undefined) return undefined;
  const parsed = passwordSignInSchema.shape.password.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
/** A payload builder is not authority. Only the coordinator's fresh committed claim permits sending it. */
export function provisioningFirstOwnerAuthCreation(
  ownerInput: unknown,
  passwordInput: unknown,
) {
  const owner = parseProvisioningFirstOwnerRecord(ownerInput),
    password = provisioningFirstOwnerPassword(passwordInput);
  if (
    !owner.dispatched ||
    owner.provisionedAt !== null ||
    password === undefined
  )
    throw new DomainError("invalid_input");
  return Object.freeze({
    id: owner.userId,
    email: owner.intent.email,
    password,
    email_confirm: true,
    app_metadata: Object.freeze({
      essential_budget_setup_owner: Object.freeze({
        requestId: owner.intent.requestId,
        originId: owner.intent.originId,
        instanceId: owner.instanceId,
      }),
    }),
  });
}
/** Correlation only; active Auth/projected-user checks remain inside guarded SQL finalization. */
export function matchesProvisioningFirstOwnerAuth(
  ownerInput: unknown,
  userInput: unknown,
): boolean {
  try {
    const owner = parseProvisioningFirstOwnerRecord(ownerInput),
      user = authUserSchema.safeParse(userInput);
    return (
      owner.dispatched &&
      user.success &&
      user.data.id === owner.userId &&
      user.data.email.toLowerCase() === owner.intent.email &&
      user.data.app_metadata.essential_budget_setup_owner.requestId ===
        owner.intent.requestId &&
      user.data.app_metadata.essential_budget_setup_owner.originId ===
        owner.intent.originId &&
      user.data.app_metadata.essential_budget_setup_owner.instanceId ===
        owner.instanceId
    );
  } catch {
    return false;
  }
}
/** An existing different account or unknown creation outcome requires original recovery, never adoption. */
export function provisioningFirstOwnerAuthFailure(
  status: number,
  body: unknown,
) {
  const error = admissionAuthFailure(status, body);
  return error.code === "duplicate_identity" ||
    error.code === "transport_outcome_unknown"
    ? new DomainError("recovery_required")
    : error;
}
export function provisioningFirstOwnerResult(
  ownerInput: unknown,
  passwordOutcomeInput: unknown,
) {
  const owner = parseProvisioningFirstOwnerRecord(ownerInput),
    outcome = passwordOutcomeSchema.safeParse(passwordOutcomeInput);
  if (!outcome.success) throw new DomainError("invalid_input");
  if (owner.provisionedAt === null) throw new DomainError("recovery_required");
  return Object.freeze({ owner, passwordOutcome: outcome.data });
}
