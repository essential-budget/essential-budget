import { expect, it } from "vitest";
import { DomainError } from "../src/primitives.js";
import {
  parseProvisioningIntent,
  parseProvisioningProject,
  provisioningProjectName,
  matchesProvisioningProject,
} from "../src/hosted-provisioning-project.js";
import {
  parseProvisioningProjectRecord as parse,
  mergeProvisioningProjectRecords as merge,
  markProvisioningProjectDispatched as dispatch,
  observeProvisioningProject as observe,
  provisioningProjectRecoveryAction as action,
  provisioningStorageFailure,
} from "../src/hosted-provisioning-recovery.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-organization",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const name = "essential-budget-00000000-0000-4000-8000-000000000001";
const wire = {
  ref: "abcdefghijklmnopqrst",
  organization_slug: intent.organizationSlug,
  name,
  region: intent.region,
  created_at: "2026-11-16T13:00:00.123456+01:00",
  status: "COMING_UP",
};
const identity = {
  reference: wire.ref,
  organizationSlug: intent.organizationSlug,
  name,
  region: intent.region,
  createdAt: "2026-11-16T12:00:00.123Z",
};
const prepared = { format: 1, intent, dispatched: false, project: null },
  dispatched = { ...prepared, dispatched: true },
  observed = { ...dispatched, project: identity };

it("rejects a missing project observation even when the surrounding record permits no result", () => {
  expect(() => observe(dispatched, null)).toThrow("invalid_input");
  expect(() => observe(prepared, null)).toThrow("invalid_input");
});

it("correlates stored records to the selected key and sanitizes storage diagnostics", () => {
  expect(parse(prepared, intent.runId)).toEqual(prepared);
  expect(() => parse(prepared, "00000000-0000-4000-8000-000000000002")).toThrow(
    "invalid_input",
  );
  for (const code of [
    "invalid_input",
    "duplicate_request_mismatch",
    "not_found",
    "cancelled",
    "capability_unavailable",
  ] as const)
    expect(provisioningStorageFailure(new DomainError(code))).toMatchObject({
      code,
      message: code,
    });
  for (const value of [
    null,
    new Error("synthetic-private-storage-path"),
    new DomainError("secret_required"),
    Object.assign(new DomainError("denied"), {
      code: "synthetic-private-code",
    }),
  ])
    expect(provisioningStorageFailure(value)).toMatchObject({
      code: "retry_later",
      message: "retry_later",
    });
});

it("separates a public immutable intent and project projection from transient response details", () => {
  const input = structuredClone(intent),
    parsed = parseProvisioningIntent(input);
  expect(parsed).toEqual(intent);
  expect(Object.isFrozen(parsed)).toBe(true);
  input.groupName = "Changed";
  expect(parsed.groupName).toBe("Synthetic group");
  expect(provisioningProjectName(intent.runId)).toBe(name);
  const project = parseProvisioningProject({
    ...wire,
    database: { host: "private.example.test" },
    service_key: "synthetic-private-key",
    id: "deprecated-id",
  });
  expect(project).toEqual({ identity, status: "COMING_UP" });
  expect(Object.isFrozen(project)).toBe(true);
  expect(Object.isFrozen(project.identity)).toBe(true);
  expect(JSON.stringify(project)).not.toMatch(
    /database|host|service_key|private|deprecated/,
  );
  expect(
    parseProvisioningProject({
      ...wire,
      created_at: "2026-11-16T12:00:00.123Z",
      status: "ACTIVE_HEALTHY",
    }),
  ).toEqual({ identity, status: "ACTIVE_HEALTHY" });
  expect(matchesProvisioningProject(parsed, identity)).toBe(true);
  for (const change of [
    { organizationSlug: "foreign" },
    { region: "eu-west-1" },
    { name: "foreign" },
  ])
    expect(matchesProvisioningProject(parsed, { ...identity, ...change })).toBe(
      false,
    );
});

it.each([
  null,
  {},
  { ...intent, runId: "secret" },
  { ...intent, organizationSlug: "../foreign" },
  { ...intent, region: "https://foreign.example.test" },
  { ...intent, groupName: " " },
  { ...intent, groupName: "a".repeat(121) },
  { ...intent, requestedAt: "yesterday" },
  { ...intent, buildId: "not-a-build" },
  { ...intent, managementToken: "synthetic-token" },
])("rejects invalid or credential-bearing intent (%#)", (value) => {
  expect(() => parseProvisioningIntent(value)).toThrow("invalid_input");
});
it("rejects an invalid correlation UUID without exposing its value", () => {
  expect(() => provisioningProjectName("synthetic-private-token")).toThrow(
    /^invalid_input$/,
  );
});
it.each([
  null,
  {},
  { ...wire, ref: "a".repeat(19) },
  { ...wire, ref: "A".repeat(20) },
  { ...wire, organization_slug: "" },
  { ...wire, name: "" },
  { ...wire, name: "a".repeat(257) },
  { ...wire, region: "" },
  { ...wire, created_at: "2026-02-30T00:00:00Z" },
  { ...wire, created_at: "0000-01-01T00:00:00Z" },
  { ...wire, created_at: "9999-12-31T23:59:59-01:00" },
  { ...wire, status: "unrecognized-service-state" },
  { ...wire, ref: undefined, id: wire.ref },
  {
    ...wire,
    organization_slug: undefined,
    organization_id: intent.organizationSlug,
  },
])(
  "requires current project identity fields and valid timestamps/status (%#)",
  (value) => {
    expect(() => parseProvisioningProject(value)).toThrow(/^invalid_input$/);
  },
);
it("records dispatch before creation and recovers only the original after uncertainty", () => {
  expect(action(prepared)).toBe("claim-create");
  expect(dispatch(prepared)).toEqual(dispatched);
  expect(action(dispatched)).toBe("find-original");
  expect(() => dispatch(dispatched)).toThrow("duplicate_request_mismatch");
  expect(observe(dispatched, identity)).toEqual(observed);
  expect(action(observed)).toBe("verify-original");
  expect(() => dispatch(observed)).toThrow("duplicate_request_mismatch");
  expect(() => observe(prepared, identity)).toThrow("invalid_input");
  expect(observe(observed, identity)).toEqual(observed);
  expect(() =>
    observe(observed, { ...identity, reference: "b".repeat(20) }),
  ).toThrow("duplicate_request_mismatch");
});
it("merges concurrent progress monotonically and detaches every persisted level", () => {
  for (const left of [prepared, dispatched, observed]) {
    for (const right of [prepared, dispatched, observed]) {
      const result = merge(left, right);
      expect(result).toEqual({
        ...prepared,
        dispatched: left.dispatched || right.dispatched,
        project: left.project ?? right.project,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.intent)).toBe(true);
    }
  }
  const input = structuredClone(observed),
    result = parse(input);
  expect(Object.isFrozen(result.project)).toBe(true);
  input.project.reference = "b".repeat(20);
  input.intent.groupName = "Changed";
  expect(result).toEqual(observed);
  expect(JSON.parse(JSON.stringify(result))).toEqual(observed);
});
it.each([
  { ...intent, runId: "00000000-0000-4000-8000-000000000002" },
  { ...intent, organizationSlug: "other" },
  { ...intent, region: "eu-west-1" },
  { ...intent, groupName: "Other" },
  { ...intent, requestedAt: "2026-11-16T12:00:01.000Z" },
  { ...intent, buildId: "b".repeat(64) },
])(
  "never combines progress for different reviewed setup intentions (%#)",
  (value) => {
    expect(() => merge(prepared, { ...prepared, intent: value })).toThrow(
      "duplicate_request_mismatch",
    );
  },
);
it.each([
  null,
  {},
  { ...prepared, format: 2 },
  { ...prepared, dispatched: "true" },
  { ...prepared, project: identity },
  { ...prepared, databasePassword: "synthetic-password" },
  { ...prepared, tokenDigest: "a".repeat(64) },
  { ...observed, project: { ...identity, managementToken: "synthetic-token" } },
  { ...observed, project: { ...identity, region: "eu-west-1" } },
  { ...observed, project: { ...identity, organizationSlug: "foreign" } },
  { ...observed, project: { ...identity, name: "foreign" } },
])(
  "refuses malformed, impossible and expanded public progress (%#)",
  (value) => {
    expect(() => parse(value)).toThrow("invalid_input");
  },
);
it.each([
  { reference: "b".repeat(20) },
  { createdAt: "2026-11-16T12:00:00.124Z" },
])(
  "does not replace a known original with conflicting identity (%#)",
  (change) => {
    expect(() =>
      merge(observed, { ...observed, project: { ...identity, ...change } }),
    ).toThrow("duplicate_request_mismatch");
  },
);
