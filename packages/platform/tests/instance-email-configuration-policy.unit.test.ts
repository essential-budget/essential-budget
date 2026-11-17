import { expect, it } from "vitest";
import { instanceEmailConfigurationIntent } from "@essential-budget/core/instance-email-configuration";
import { instanceInvitationEmailIntent } from "@essential-budget/core/instance-invitation-email";
import {
  emailRuntimeConfiguration,
  emailRuntimeEnvironment,
  emailConfigurationDatabaseRequest,
  emailConfigurationStatus,
  emailConfigurationReceipt,
  emailConfigurationOriginal,
  emailConfigurationUseRequest,
  emailConfigurationForDelivery,
} from "../src/server/instance-email-configuration-policy.js";
import {
  emailId as id,
  emailConfig as legacy,
  emailService as service,
  emailIdentity as identity,
  emailRequest,
  emailAttempt as attempt,
} from "./instance-invitation-email-handler-fixture.js";
const configuration = {
  connectionId: legacy.connection.id,
  groupName: legacy.connection.name,
  appOrigin: legacy.appOrigin,
  provider: legacy.provider,
};
const request = {
  command: "instance-email.configure",
  requestId: id(20),
  expectedVersion: 0,
  configuration,
};
const disabled = {
  command: "instance-email.disable",
  requestId: id(21),
  expectedVersion: 1,
};
const intent = instanceEmailConfigurationIntent(request);
if (intent.command !== "instance-email.configure")
  throw new Error("Expected configure intent");
const committedAt = "2026-11-16T12:00:00.000Z";
const receipt = {
  ...intent,
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  version: 1,
  committedAt,
};
const disableReceipt = {
  ...disabled,
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  version: 2,
  configuration: null,
  committedAt,
};
const absent = {
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  version: 0,
  source: "none",
  configuration: null,
  updatedAt: null,
};
const saved = {
  ...absent,
  version: 1,
  source: "instance",
  configuration: receipt.configuration,
  updatedAt: committedAt,
};
const runtime = emailRuntimeConfiguration({ service, deployment: legacy });
const bare = emailRuntimeConfiguration({ service });
const environment = {
  url: `https://${service.projectReference}.supabase.co`,
  publishableKeys: JSON.stringify({ default: service.publishableKey }),
  secretKeys: JSON.stringify({ default: service.secretKey }),
};
const reserve = {
  command: "instance-invitation.email-reserve",
  intent: instanceInvitationEmailIntent(emailRequest, "cd".repeat(32)),
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  sessionId: identity.sessionId,
};

it("captures either legacy or service-only settings without requiring a deployment credential", () => {
  expect(emailRuntimeConfiguration(legacy)).toEqual(runtime);
  expect(emailRuntimeConfiguration({ service, deployment: null })).toEqual(
    bare,
  );
  expect(bare).toEqual({ service, deployment: null });
  for (const object of [runtime, runtime.service, runtime.deployment, bare])
    expect(Object.isFrozen(object)).toBe(true);
  expect(runtime.service).not.toBe(service);
  expect(emailRuntimeEnvironment({ service: environment })).toEqual({
    service: { ...service, timeoutMs: 10000 },
    deployment: null,
  });
  expect(
    emailRuntimeEnvironment({
      service: environment,
      email: JSON.stringify(configuration),
    }),
  ).toEqual({
    service: { ...service, timeoutMs: 10000 },
    deployment: { ...legacy, service: { ...service, timeoutMs: 10000 } },
  });
});
it.each([
  null,
  {},
  { service: {} },
  { service, deployment: {} },
  { service, extra: true },
  ...[
    { projectReference: "b".repeat(20) },
    { publishableKey: "sb_publishable_" + "x".repeat(32) },
    { secretKey: "sb_secret_" + "x".repeat(32) },
  ].map((patch) => ({ service: { ...service, ...patch }, deployment: legacy })),
])(
  "sanitizes malformed or cross-service deployment configuration (%#)",
  (input) => {
    expect(() => emailRuntimeConfiguration(input)).toThrow(
      "capability_unavailable",
    );
  },
);
it.each([
  null,
  {},
  { service: {} },
  { service: environment, email: "bad json" },
  { service: environment, email: "x".repeat(16385) },
  { service: environment, email: null },
])("sanitizes unavailable environment (%#)", (input) => {
  expect(() => emailRuntimeEnvironment(input)).toThrow(
    "capability_unavailable",
  );
});
it("uses only authenticated identity fields for protected writes", () => {
  const value = emailConfigurationDatabaseRequest(request, identity);
  expect(value).toEqual({
    authority: {
      actorId: identity.actorId,
      instanceId: identity.instanceId,
      sessionId: identity.sessionId,
    },
    request,
  });
  expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(value.authority)).toBe(true);
  expect(Object.isFrozen(value.request)).toBe(true);
  expect(() => emailConfigurationDatabaseRequest(request, {})).toThrow(
    "transport_outcome_unknown",
  );
  expect(() =>
    emailConfigurationDatabaseRequest({ ...request, actorId: id(9) }, identity),
  ).toThrow("invalid_input");
});
it("projects safe deployment metadata only at version zero and retains explicit disabled status", () => {
  expect(emailConfigurationStatus(absent, identity, bare)).toEqual(absent);
  const inherited = emailConfigurationStatus(
    absent,
    identity,
    emailRuntimeConfiguration({
      ...legacy,
      appOrigin: "https://BUDGET.example.test/",
    }),
  );
  expect(inherited).toEqual({
    ...absent,
    source: "deployment",
    configuration: receipt.configuration,
  });
  expect(JSON.stringify(inherited)).not.toMatch(
    /apiKey|secretKey|re_synthetic|vaultId|username|password/,
  );
  const current = emailConfigurationStatus(saved, identity, runtime);
  expect(current).toEqual(saved);
  for (const object of [
    current,
    current.configuration,
    current.configuration?.provider,
  ])
    expect(Object.isFrozen(object)).toBe(true);
  expect(current.configuration).not.toBe(saved.configuration);
  const disabledStatus = { ...saved, version: 2, configuration: null };
  expect(emailConfigurationStatus(disabledStatus, identity, runtime)).toEqual(
    disabledStatus,
  );
});
it.each([
  null,
  { ...absent, actorId: id(8) },
  { ...absent, instanceId: id(8) },
  { ...absent, source: "deployment", configuration: receipt.configuration },
  { ...saved, configuration },
  { ...saved, vaultId: id(8) },
])(
  "refuses malformed, foreign or secret-bearing current metadata (%#)",
  (value) => {
    expect(() => emailConfigurationStatus(value, identity, runtime)).toThrow(
      "transport_outcome_unknown",
    );
  },
);
it("confirms exact configure and disable receipts without replacing their historical facts", () => {
  const configured = emailConfigurationReceipt(request, receipt, identity);
  expect(configured).toEqual(receipt);
  for (const object of [
    configured,
    configured.configuration,
    configured.configuration?.provider,
  ])
    expect(Object.isFrozen(object)).toBe(true);
  expect(emailConfigurationReceipt(disabled, disableReceipt, identity)).toEqual(
    disableReceipt,
  );
  expect(emailConfigurationOriginal(intent, receipt, identity)).toEqual(
    receipt,
  );
  expect(emailConfigurationOriginal(intent, null, identity)).toBeNull();
  expect(
    emailConfigurationOriginal(disabled, disableReceipt, identity),
  ).toEqual(disableReceipt);
  expect(() => emailConfigurationOriginal(intent, null, {})).toThrow(
    "transport_outcome_unknown",
  );
  expect(() => emailConfigurationOriginal(request, null, identity)).toThrow(
    "invalid_input",
  );
});
it.each([
  null,
  { ...receipt, requestId: id(99) },
  { ...receipt, actorId: id(99) },
  { ...receipt, instanceId: id(99) },
  { ...receipt, version: 2 },
  { ...receipt, configuration },
  { ...receipt, input_sha256: "ab".repeat(32) },
])(
  "refuses uncertain or uncorrelated original and committed outcomes (%#)",
  (value) => {
    expect(() => emailConfigurationReceipt(request, value, identity)).toThrow(
      "transport_outcome_unknown",
    );
    if (value !== null)
      expect(() => emailConfigurationOriginal(intent, value, identity)).toThrow(
        "transport_outcome_unknown",
      );
  },
);
it("binds protected use to the exact newly reserved invitation attempt", () => {
  const result = emailConfigurationUseRequest(reserve, attempt);
  expect(result).toEqual({
    authority: {
      actorId: identity.actorId,
      instanceId: identity.instanceId,
      sessionId: identity.sessionId,
    },
    requestId: emailRequest.requestId,
    attemptToken: attempt.attemptToken,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.authority)).toBe(true);
  for (const [command, value] of [
    [null, attempt],
    [reserve, null],
    [reserve, { dispatch: false, receipt: attempt.receipt }],
    [{ ...reserve, actorId: id(99) }, attempt],
  ])
    expect(() => emailConfigurationUseRequest(command, value)).toThrow(
      "transport_outcome_unknown",
    );
});
it("selects saved credentials with server-derived project identity and never falls back after disable", () => {
  expect(
    emailConfigurationForDelivery({ version: 0, configuration: null }, runtime),
  ).toEqual(legacy);
  const savedConfiguration = {
    ...configuration,
    connectionId: id(99),
    groupName: "Saved group",
    provider: { ...configuration.provider, apiKey: "re_rotated" },
  };
  const selected = emailConfigurationForDelivery(
    { version: 2, configuration: savedConfiguration },
    runtime,
  );
  expect(selected).toEqual({
    ...legacy,
    connection: { ...legacy.connection, id: id(99), name: "Saved group" },
    provider: savedConfiguration.provider,
  });
  for (const object of [selected, selected.provider, selected.connection])
    expect(Object.isFrozen(object)).toBe(true);
  expect(() =>
    emailConfigurationForDelivery({ version: 0, configuration: null }, bare),
  ).toThrow("capability_unavailable");
  expect(() =>
    emailConfigurationForDelivery({ version: 3, configuration: null }, runtime),
  ).toThrow("capability_unavailable");
});
it.each([
  null,
  {},
  { version: -1, configuration: null },
  { version: 0, configuration },
  {
    version: 1,
    configuration: { ...configuration, projectReference: "b".repeat(20) },
  },
  { version: 1, configuration: receipt.configuration },
])(
  "refuses malformed or secret-substituted protected results (%#)",
  (input) => {
    expect(() => emailConfigurationForDelivery(input, runtime)).toThrow(
      "transport_outcome_unknown",
    );
  },
);
