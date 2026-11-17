import { expect, it } from "vitest";
import {
  provisioningService as service,
  provisioningServiceConfiguration as configuration,
  provisioningServiceConfigurationPatch as patch,
  requireProvisioningServiceOriginal as original,
} from "../src/hosted-provisioning-services.js";
const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  createdAt: intent.requestedAt,
};
const record = { format: 1, intent, dispatched: true, project };
const origin = {
  format: 1,
  originId: "00000000-0000-4000-8000-000000000002",
  createdAt: intent.requestedAt,
  intent,
  project,
};
it.each(["auth", "realtime"] as const)(
  "projects only the required %s setting and preserves explicit unknown separately from false",
  (name) => {
    const key = name === "auth" ? "disable_signup" : "private_only";
    expect(service(name)).toBe(name);
    expect(patch(name)).toEqual({ [key]: true });
    expect(Object.isFrozen(patch(name))).toBe(true);
    for (const value of [true, false, null]) {
      const response = {
        [key]: value,
        smtp_pass: "private-provider-value",
        diagnostic: { secret: "private-provider-value" },
      };
      const observed = configuration(name, response);
      expect(observed).toEqual({
        service: name,
        value,
        configured: value === true,
      });
      expect(Object.isFrozen(observed)).toBe(true);
      response[key] = false;
      expect(observed.value).toBe(value);
      expect(JSON.stringify(observed)).not.toContain("private-provider-value");
    }
  },
);
it.each(["auth", "realtime"] as const)(
  "refuses missing or malformed %s fields without assuming defaults",
  (name) => {
    const key = name === "auth" ? "disable_signup" : "private_only";
    for (const input of [
      null,
      [],
      {},
      { [key]: "true" },
      { [key]: 1 },
      { [key]: undefined },
    ])
      expect(() => configuration(name, input)).toThrow(
        "capability_unavailable",
      );
  },
);
it("refuses unapproved service names and arbitrary patch fields", () => {
  for (const input of [
    "storage",
    "../auth",
    null,
    { service: "auth", disable_signup: false },
  ]) {
    expect(() => service(input)).toThrow("invalid_input");
    expect(() => patch(input)).toThrow("invalid_input");
    expect(() => configuration(input, {})).toThrow("invalid_input");
  }
});
it("binds settings to the original claimed project and creation build", () => {
  expect(original(origin, origin, record, intent.buildId)).toEqual(origin);
  expect(
    Object.isFrozen(original(origin, origin, record, intent.buildId)),
  ).toBe(true);
  for (const change of [
    { originId: "00000000-0000-4000-8000-000000000003" },
    { createdAt: "2026-11-17T12:00:01.000Z" },
    { intent: { ...intent, groupName: "Different group" } },
    { project: { ...project, reference: "bcdefghijklmnopqrstu" } },
    { intent: null, project: null },
  ])
    expect(() =>
      original(origin, { ...origin, ...change }, record, intent.buildId),
    ).toThrow("duplicate_request_mismatch");
  expect(() => original(origin, origin, record, "c".repeat(64))).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    original(
      { ...origin, intent: null, project: null },
      origin,
      record,
      intent.buildId,
    ),
  ).toThrow("duplicate_request_mismatch");
});
