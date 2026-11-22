import { z } from "zod";
import {
  DomainError,
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { connectionAppOrigin } from "./hosted-connection.js";
import {
  emailProviderConfigurationSchema,
  emailProviderSettingsSchema,
  emailProviderSettings,
} from "./email-provider-configuration.js";

const messageContext = {
  connectionId: uuidSchema,
  groupName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u),
  appOrigin: z
    .string()
    .max(2048)
    .refine((value) => {
      try {
        return (
          value.startsWith("https://") && connectionAppOrigin(value) === value
        );
      } catch {
        return false;
      }
    }),
};

/** Reviewed administrator settings, not caller-selected fields on an email send. */
export const instanceEmailSettingsSchema = z.strictObject({
  ...messageContext,
  provider: emailProviderSettingsSchema,
});
export type InstanceEmailSettings = z.infer<typeof instanceEmailSettingsSchema>;

/** Credentials are transient and never form part of public receipts or browser recovery. */
export const instanceEmailConfigurationSchema = z.strictObject({
  ...messageContext,
  provider: emailProviderConfigurationSchema,
});
export type InstanceEmailConfiguration = z.infer<
  typeof instanceEmailConfigurationSchema
>;

const identity = { requestId: uuidSchema, expectedVersion: countSchema };
const disable = z.strictObject({
  ...identity,
  command: z.literal("instance-email.disable"),
});
const configure = z.strictObject({
  ...identity,
  command: z.literal("instance-email.configure"),
  configuration: instanceEmailConfigurationSchema,
});
export const instanceEmailConfigurationRequestSchema = z.discriminatedUnion(
  "command",
  [configure, disable],
);
export type InstanceEmailConfigurationRequest = z.infer<
  typeof instanceEmailConfigurationRequestSchema
>;
export const instanceEmailConfigurationIntentSchema = z.discriminatedUnion(
  "command",
  [configure.extend({ configuration: instanceEmailSettingsSchema }), disable],
);
export type InstanceEmailConfigurationIntent = z.infer<
  typeof instanceEmailConfigurationIntentSchema
>;

export const instanceEmailConfigurationOperationSchema = z.union([
  instanceEmailConfigurationRequestSchema,
  z.strictObject({ command: z.literal("instance-email.status") }),
  z.strictObject({
    command: z.literal("instance-email.read"),
    intent: instanceEmailConfigurationIntentSchema,
  }),
]);
export type InstanceEmailConfigurationOperation = z.infer<
  typeof instanceEmailConfigurationOperationSchema
>;

export const instanceEmailConfigurationStatusSchema = z
  .strictObject({
    actorId: uuidSchema,
    instanceId: uuidSchema,
    version: countSchema,
    source: z.enum(["none", "deployment", "instance"]),
    configuration: instanceEmailSettingsSchema.nullable(),
    updatedAt: instantSchema.nullable(),
  })
  .refine((value) =>
    value.version === 0
      ? value.updatedAt === null &&
        (value.source === "none"
          ? value.configuration === null
          : value.source === "deployment" && value.configuration !== null)
      : value.source === "instance" && value.updatedAt !== null,
  );
export type InstanceEmailConfigurationStatus = z.infer<
  typeof instanceEmailConfigurationStatusSchema
>;

export const instanceEmailConfigurationReceiptSchema = z
  .strictObject({
    ...identity,
    command: z.enum(["instance-email.configure", "instance-email.disable"]),
    actorId: uuidSchema,
    instanceId: uuidSchema,
    version: versionSchema,
    configuration: instanceEmailSettingsSchema.nullable(),
    committedAt: instantSchema,
  })
  .refine(
    (value) =>
      value.version - value.expectedVersion === 1 &&
      (value.command === "instance-email.disable"
        ? value.configuration === null
        : value.configuration !== null),
  );
export type InstanceEmailConfigurationReceipt = z.infer<
  typeof instanceEmailConfigurationReceiptSchema
>;

export function parseInstanceEmailConfigurationRequest(input: unknown) {
  const parsed = instanceEmailConfigurationRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const request = parsed.data;
  if (request.command === "instance-email.disable")
    return Object.freeze(request);
  return Object.freeze({
    ...request,
    configuration: Object.freeze({
      ...request.configuration,
      provider: Object.freeze(request.configuration.provider),
    }),
  });
}

/** Explicit projection keeps API keys, usernames, passwords and credential hashes out of recovery. */
export function instanceEmailConfigurationIntent(
  input: unknown,
): Readonly<InstanceEmailConfigurationIntent> {
  const request = parseInstanceEmailConfigurationRequest(input);
  if (request.command === "instance-email.disable") return request;
  return Object.freeze({
    ...request,
    configuration: Object.freeze({
      connectionId: request.configuration.connectionId,
      groupName: request.configuration.groupName,
      appOrigin: request.configuration.appOrigin,
      provider: emailProviderSettings(request.configuration.provider),
    }),
  });
}

/** Reads never accept transient credentials or reconstruct a write. */
export function parseInstanceEmailConfigurationIntent(input: unknown) {
  const parsed = instanceEmailConfigurationIntentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const intent = parsed.data;
  if (intent.command === "instance-email.disable") return Object.freeze(intent);
  return Object.freeze({
    ...intent,
    configuration: Object.freeze({
      ...intent.configuration,
      provider: Object.freeze(intent.configuration.provider),
    }),
  });
}

export function parseInstanceEmailConfigurationOperation(input: unknown) {
  const parsed = instanceEmailConfigurationOperationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const operation = parsed.data;
  if (operation.command === "instance-email.status")
    return Object.freeze(operation);
  if (operation.command === "instance-email.read")
    return Object.freeze({
      command: operation.command,
      intent: parseInstanceEmailConfigurationIntent(operation.intent),
    });
  return parseInstanceEmailConfigurationRequest(operation);
}

/** A matching historical receipt never establishes the currently active configuration. */
export function matchesInstanceEmailConfigurationReceipt(
  input: unknown,
  output: unknown,
  actorInput: unknown,
  instanceInput: unknown,
): boolean {
  const intent = instanceEmailConfigurationIntentSchema.safeParse(input),
    receipt = instanceEmailConfigurationReceiptSchema.safeParse(output),
    actor = uuidSchema.safeParse(actorInput),
    instance = uuidSchema.safeParse(instanceInput);
  if (
    !intent.success ||
    !receipt.success ||
    !actor.success ||
    !instance.success
  )
    return false;
  const expected = intent.data,
    actual = receipt.data;
  return (
    actual.command === expected.command &&
    actual.requestId === expected.requestId &&
    actual.expectedVersion === expected.expectedVersion &&
    actual.actorId === actor.data &&
    actual.instanceId === instance.data &&
    (expected.command === "instance-email.disable" ||
      JSON.stringify(actual.configuration) ===
        JSON.stringify(expected.configuration))
  );
}

function frozenInstanceEmailSettings(settings: InstanceEmailSettings | null) {
  return settings === null
    ? null
    : Object.freeze({
        ...settings,
        provider: Object.freeze(settings.provider),
      });
}

/** Strict detached public data; rejected private fields never enter diagnostics or state. */
export function parseInstanceEmailConfigurationStatus(input: unknown) {
  const parsed = instanceEmailConfigurationStatusSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({
    ...parsed.data,
    configuration: frozenInstanceEmailSettings(parsed.data.configuration),
  });
}
export function parseInstanceEmailConfigurationReceipt(input: unknown) {
  const parsed = instanceEmailConfigurationReceiptSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({
    ...parsed.data,
    configuration: frozenInstanceEmailSettings(parsed.data.configuration),
  });
}
