import { instanceInvitationEmailIntent } from "@essential-budget/core/instance-invitation-email";
import { describe, expect, it } from "vitest";
import {
  invitationEmailConfiguration,
  invitationEmailEnvironment,
  invitationEmailCompletedReceipt,
} from "../src/server/instance-invitation-email-policy.js";
import {
  emailConfig as config,
  emailService as service,
  emailRequest as request,
  emailIdentity as identity,
  emailAttempt as attempt,
  emailReceipt as receipt,
  emailId as id,
} from "./instance-invitation-email-handler-fixture.js";
const command = {
  command: "instance-invitation.email-reserve",
  intent: instanceInvitationEmailIntent(request, "cd".repeat(32)),
  actorId: identity.actorId,
  instanceId: identity.instanceId,
  sessionId: identity.sessionId,
};
const completed = {
  ...receipt,
  state: "accepted",
  completedAt: "2026-11-15T12:00:01.000Z",
};
describe("invitation email server policy", () => {
  it("freezes trusted provider and group configuration", () => {
    const result = invitationEmailConfiguration(config);
    expect(result).toEqual(config);
    for (const object of [
      result,
      result.service,
      result.provider,
      result.connection,
    ])
      expect(Object.isFrozen(object)).toBe(true);
    expect(result.connection).not.toBe(config.connection);
  });
  it.each([
    null,
    {},
    { ...config, service: {} },
    { ...config, provider: {} },
    {
      ...config,
      connection: { ...config.connection, projectReference: "b".repeat(20) },
    },
    {
      ...config,
      connection: {
        ...config.connection,
        publishableKey: "sb_publishable_" + "x".repeat(32),
      },
    },
    { ...config, connection: { ...config.connection, name: "name\u202e" } },
    { ...config, appOrigin: "http://localhost" },
    { ...config, appOrigin: "https://budget.example.test/path" },
    { ...config, appOrigin: "https://user:pass@budget.example.test" },
  ])("sanitizes invalid configuration: %#", (input) => {
    expect(() => invitationEmailConfiguration(input)).toThrow(
      "capability_unavailable",
    );
  });
  it("derives public connection keys from protected service environment", () => {
    const result = invitationEmailEnvironment({
      service: {
        url: `https://${service.projectReference}.supabase.co`,
        publishableKeys: JSON.stringify({ default: service.publishableKey }),
        secretKeys: JSON.stringify({ default: service.secretKey }),
      },
      email: JSON.stringify({
        connectionId: config.connection.id,
        groupName: config.connection.name,
        appOrigin: config.appOrigin,
        provider: config.provider,
      }),
    });
    expect(result).toEqual({
      ...config,
      service: { ...service, timeoutMs: 10000 },
    });
  });
  it.each([
    {},
    { service: {}, email: "invalid json" },
    {
      service: {
        url: `https://${service.projectReference}.supabase.co`,
        publishableKeys: JSON.stringify({ default: service.publishableKey }),
        secretKeys: JSON.stringify({ default: service.secretKey }),
      },
      email: "invalid json",
    },
  ])("rejects unavailable environment without raw diagnostics: %#", (input) => {
    expect(() => invitationEmailEnvironment(input)).toThrow(
      "capability_unavailable",
    );
  });
  it("confirms only the exact completed original outcome", () => {
    expect(
      invitationEmailCompletedReceipt(command, attempt, "accepted", completed),
    ).toEqual(completed);
    expect(
      Object.isFrozen(
        invitationEmailCompletedReceipt(
          command,
          attempt,
          "accepted",
          completed,
        ),
      ),
    ).toBe(true);
  });
  it.each([
    { command: null },
    { attempt: null },
    { attempt: { dispatch: false, receipt } },
    { result: null },
    { attempt: { ...attempt, receipt: { ...receipt, actorId: id(9) } } },
    { result: { ...completed, actorId: id(9) } },
    { result: { ...completed, attemptedAt: "2026-11-15T12:00:00.001Z" } },
    { result: { ...completed, state: "unknown" } },
    { result: { ...completed, attemptToken: id(7) } },
  ])("refuses changed or incomplete completion proof: %#", (overrides) => {
    expect(() =>
      invitationEmailCompletedReceipt(
        "command" in overrides ? overrides.command : command,
        "attempt" in overrides ? overrides.attempt : attempt,
        "accepted",
        "result" in overrides ? overrides.result : completed,
      ),
    ).toThrow("transport_outcome_unknown");
  });
});
