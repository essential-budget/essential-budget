import {
  instanceEmailConfigurationIntent,
  instanceEmailConfigurationReceiptSchema,
  instanceEmailConfigurationStatusSchema,
} from "@essential-budget/core/instance-email-configuration";
import { sessionContextSchema } from "@essential-budget/core";
import {
  connection,
  instanceId,
  userId,
  requestId,
} from "./instance-admission-browser-fixture.js";
export const scope = {
  projectReference: connection.projectReference,
  instanceId,
  actorId: userId,
};
export const context = sessionContextSchema.parse({
  connectionId: connection.id,
  instanceId,
  userId,
  mode: "hosted",
  generation: 1,
});
export const request = {
  command: "instance-email.configure",
  requestId,
  expectedVersion: 0,
  configuration: {
    connectionId: connection.id,
    groupName: "Synthetic group",
    appOrigin: "https://budget.example.test",
    provider: {
      provider: "resend",
      sender: "sender@example.test",
      apiKey: "re_synthetic",
      timeoutMs: 10000,
    },
  },
};
export const disable = {
  command: "instance-email.disable",
  requestId,
  expectedVersion: 0,
};
export const intent = instanceEmailConfigurationIntent(request);
export function receipt(input: unknown = request) {
  const original = instanceEmailConfigurationIntent(input);
  return instanceEmailConfigurationReceiptSchema.parse({
    ...original,
    actorId: userId,
    instanceId,
    version: original.expectedVersion + 1,
    configuration:
      original.command === "instance-email.configure"
        ? original.configuration
        : null,
    committedAt: "2026-11-16T12:00:00.000Z",
  });
}
export function status() {
  return instanceEmailConfigurationStatusSchema.parse({
    actorId: userId,
    instanceId,
    version: 0,
    source: "none",
    configuration: null,
    updatedAt: null,
  });
}
export const original = { version: 1, scope, intent, receipt: null };
