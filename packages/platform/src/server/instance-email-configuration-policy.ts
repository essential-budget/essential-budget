import { z } from "zod";
import { DomainError, countSchema } from "@essential-budget/core/primitives";
import { connectionAppOrigin } from "@essential-budget/core/hosted-connection";
import { instanceAdmissionIdentitySchema } from "@essential-budget/core/instance-admission";
import { emailProviderSettings } from "@essential-budget/core/email-provider-configuration";
import {
  instanceEmailConfigurationSchema,
  instanceEmailConfigurationStatusSchema,
  instanceEmailConfigurationReceiptSchema,
  parseInstanceEmailConfigurationRequest,
  parseInstanceEmailConfigurationIntent,
  instanceEmailConfigurationIntent,
  matchesInstanceEmailConfigurationReceipt,
  type InstanceEmailSettings,
} from "@essential-budget/core/instance-email-configuration";
import {
  instanceInvitationEmailReserveSchema,
  instanceInvitationEmailAttemptSchema,
  matchesInstanceInvitationEmailAttempt,
} from "@essential-budget/core/instance-invitation-email-attempt";
import {
  hostedServiceConfiguration,
  hostedServiceEnvironment,
} from "./hosted-service-policy.js";
import {
  invitationEmailConfiguration,
  invitationEmailEnvironment,
} from "./instance-invitation-email-policy.js";

const runtimeSchema = z.strictObject({
  service: z.unknown(),
  deployment: z.unknown().optional(),
});
/** Both the former configured factory and the optional deployment form obey saved overrides. */
export function emailRuntimeConfiguration(input: unknown) {
  try {
    const parsed = runtimeSchema.safeParse(input);
    const legacy = parsed.success ? null : invitationEmailConfiguration(input);
    const service = Object.freeze(
      hostedServiceConfiguration(
        parsed.success ? parsed.data.service : legacy!.service,
      ),
    );
    const selected = parsed.success ? parsed.data.deployment : legacy;
    const deployment =
      selected === undefined || selected === null
        ? null
        : invitationEmailConfiguration(selected);
    if (
      deployment &&
      (deployment.service.projectReference !== service.projectReference ||
        deployment.service.publishableKey !== service.publishableKey ||
        deployment.service.secretKey !== service.secretKey)
    )
      throw new Error("configuration");
    return Object.freeze({ service, deployment });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
export type EmailRuntimeConfiguration = ReturnType<
  typeof emailRuntimeConfiguration
>;
const environmentSchema = z.strictObject({
  service: z.unknown(),
  email: z.string().max(16384).optional(),
});
export function emailRuntimeEnvironment(input: unknown) {
  try {
    const value = environmentSchema.parse(input);
    return emailRuntimeConfiguration({
      service: hostedServiceEnvironment(value.service),
      deployment:
        value.email === undefined
          ? null
          : invitationEmailEnvironment({
              service: value.service,
              email: value.email,
            }),
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
function authority(input: unknown) {
  const parsed = instanceAdmissionIdentitySchema.safeParse(input);
  if (!parsed.success) throw new DomainError("transport_outcome_unknown");
  const value = parsed.data;
  return Object.freeze({
    actorId: value.actorId,
    instanceId: value.instanceId,
    sessionId: value.sessionId,
  });
}
function frozenSettings(settings: InstanceEmailSettings | null) {
  return settings === null
    ? null
    : Object.freeze({
        ...settings,
        provider: Object.freeze(settings.provider),
      });
}
export function emailConfigurationDatabaseRequest(
  input: unknown,
  identity: unknown,
) {
  return Object.freeze({
    authority: authority(identity),
    request: parseInstanceEmailConfigurationRequest(input),
  });
}
/** A status is current only within the authenticated instance; only zero can inherit deployment. */
export function emailConfigurationStatus(
  input: unknown,
  identity: unknown,
  runtime: EmailRuntimeConfiguration,
) {
  const current = authority(identity),
    parsed = instanceEmailConfigurationStatusSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.actorId !== current.actorId ||
    parsed.data.instanceId !== current.instanceId ||
    parsed.data.source === "deployment"
  )
    throw new DomainError("transport_outcome_unknown");
  const status = parsed.data;
  if (status.version === 0 && runtime.deployment) {
    const deployment = runtime.deployment;
    return Object.freeze({
      ...status,
      source: "deployment" as const,
      configuration: frozenSettings({
        connectionId: deployment.connection.id,
        groupName: deployment.connection.name,
        appOrigin: connectionAppOrigin(deployment.appOrigin),
        provider: emailProviderSettings(deployment.provider),
      }),
    });
  }
  return Object.freeze({
    ...status,
    configuration: frozenSettings(status.configuration),
  });
}
export function emailConfigurationReceipt(
  input: unknown,
  result: unknown,
  identity: unknown,
) {
  const intent = instanceEmailConfigurationIntent(input);
  return confirmedReceipt(intent, result, identity);
}
function confirmedReceipt(intent: unknown, result: unknown, identity: unknown) {
  const current = authority(identity);
  if (
    !matchesInstanceEmailConfigurationReceipt(
      intent,
      result,
      current.actorId,
      current.instanceId,
    )
  )
    throw new DomainError("transport_outcome_unknown");
  const receipt = instanceEmailConfigurationReceiptSchema.parse(result);
  return Object.freeze({
    ...receipt,
    configuration: frozenSettings(receipt.configuration),
  });
}
export function emailConfigurationOriginal(
  input: unknown,
  result: unknown,
  identity: unknown,
) {
  const intent = parseInstanceEmailConfigurationIntent(input);
  authority(identity);
  return result === null ? null : confirmedReceipt(intent, result, identity);
}
/** This descriptor consumes an existing reservation; it cannot authorize another dispatch. */
export function emailConfigurationUseRequest(
  commandInput: unknown,
  attemptInput: unknown,
) {
  const command = instanceInvitationEmailReserveSchema.safeParse(commandInput),
    attempt = instanceInvitationEmailAttemptSchema.safeParse(attemptInput);
  if (
    !command.success ||
    !attempt.success ||
    !attempt.data.dispatch ||
    !matchesInstanceInvitationEmailAttempt(command.data, attempt.data)
  )
    throw new DomainError("transport_outcome_unknown");
  return Object.freeze({
    authority: Object.freeze({
      actorId: command.data.actorId,
      instanceId: command.data.instanceId,
      sessionId: command.data.sessionId,
    }),
    requestId: command.data.intent.requestId,
    attemptToken: attempt.data.attemptToken,
  });
}
const useResultSchema = z.strictObject({
  version: countSchema,
  configuration: instanceEmailConfigurationSchema.nullable(),
});
/** An explicit disable never falls back to a still-present deployment credential. */
export function emailConfigurationForDelivery(
  input: unknown,
  runtime: EmailRuntimeConfiguration,
) {
  const parsed = useResultSchema.safeParse(input);
  if (
    !parsed.success ||
    (parsed.data.version === 0 && parsed.data.configuration !== null)
  )
    throw new DomainError("transport_outcome_unknown");
  if (parsed.data.version === 0) {
    if (!runtime.deployment) throw new DomainError("capability_unavailable");
    return runtime.deployment;
  }
  const selected = parsed.data.configuration;
  if (!selected) throw new DomainError("capability_unavailable");
  return invitationEmailConfiguration({
    service: runtime.service,
    connection: {
      id: selected.connectionId,
      name: selected.groupName,
      projectReference: runtime.service.projectReference,
      publishableKey: runtime.service.publishableKey,
    },
    appOrigin: selected.appOrigin,
    provider: selected.provider,
  });
}
