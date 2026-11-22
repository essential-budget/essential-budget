import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import {
  connectionLink,
  hostedConnectionSchema,
} from "@essential-budget/core/hosted-connection";
import {
  instanceInvitationEmailReceiptSchema,
  matchesInstanceInvitationEmailReceipt,
} from "@essential-budget/core/instance-invitation-email";
import {
  instanceInvitationEmailAttemptSchema,
  instanceInvitationEmailReserveSchema,
  matchesInstanceInvitationEmailAttempt,
} from "@essential-budget/core/instance-invitation-email-attempt";
import {
  hostedServiceConfiguration,
  hostedServiceEnvironment,
} from "./hosted-service-policy.js";
import {
  emailProviderConfiguration,
  type EmailOutcome,
} from "./email-provider-policy.js";

const groupName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}]*$/u);
const configurationSchema = z.strictObject({
  service: z.unknown(),
  connection: hostedConnectionSchema.extend({ name: groupName }),
  appOrigin: z.string().max(2048),
  provider: z.unknown(),
});
/** All link metadata and outbound credentials come from protected deployment configuration. */
export function invitationEmailConfiguration(input: unknown) {
  try {
    const value = configurationSchema.parse(input),
      service = hostedServiceConfiguration(value.service),
      provider = emailProviderConfiguration(value.provider);
    if (
      value.connection.projectReference !== service.projectReference ||
      value.connection.publishableKey !== service.publishableKey
    )
      throw new Error("connection");
    connectionLink(value.connection, value.appOrigin);
    if (!value.appOrigin.startsWith("https://")) throw new Error("origin");
    return Object.freeze({
      service: Object.freeze(service),
      connection: Object.freeze(value.connection),
      appOrigin: value.appOrigin,
      provider,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
const environmentSchema = z.strictObject({
  service: z.unknown(),
  email: z.string().max(16384),
});
const emailEnvironmentSchema = z.strictObject({
  connectionId: uuidSchema,
  groupName,
  appOrigin: z.string(),
  provider: z.unknown(),
});
export function invitationEmailEnvironment(input: unknown) {
  try {
    const environment = environmentSchema.parse(input),
      service = hostedServiceEnvironment(environment.service),
      email = emailEnvironmentSchema.parse(JSON.parse(environment.email));
    return invitationEmailConfiguration({
      service,
      connection: {
        id: email.connectionId,
        name: email.groupName,
        projectReference: service.projectReference,
        publishableKey: service.publishableKey,
      },
      appOrigin: email.appOrigin,
      provider: email.provider,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
/** A completed external fact must match both the original authority and original attempt time. */
export function invitationEmailCompletedReceipt(
  commandInput: unknown,
  attemptInput: unknown,
  outcome: EmailOutcome,
  resultInput: unknown,
) {
  const command = instanceInvitationEmailReserveSchema.safeParse(commandInput),
    attempt = instanceInvitationEmailAttemptSchema.safeParse(attemptInput),
    receipt = instanceInvitationEmailReceiptSchema.safeParse(resultInput);
  if (
    !command.success ||
    !attempt.success ||
    !attempt.data.dispatch ||
    !receipt.success ||
    !matchesInstanceInvitationEmailAttempt(command.data, attempt.data) ||
    !matchesInstanceInvitationEmailReceipt(
      command.data.intent,
      receipt.data,
      command.data.actorId,
      command.data.instanceId,
    ) ||
    receipt.data.attemptedAt !== attempt.data.receipt.attemptedAt ||
    receipt.data.state !== outcome
  )
    throw new DomainError("transport_outcome_unknown");
  return Object.freeze(receipt.data);
}
