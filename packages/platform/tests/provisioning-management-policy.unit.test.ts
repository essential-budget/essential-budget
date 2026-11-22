import { expect, it } from "vitest";
import {
  provisioningManagementConfiguration as config,
  provisioningManagementCredential as credential,
  provisioningManagementRead as request,
  requireProvisioningManagementResponse as response,
  provisioningHealthServices,
} from "../src/provisioning-management-policy.js";
import {
  provisioningOrganizations as organizations,
  provisioningOrganizationPlan as plan,
  provisioningRegions as regions,
  provisioningProjectResult as project,
  provisioningHealth as health,
} from "../src/provisioning-management-results.js";

const token = { managementToken: "sbp_fc_synthetic_only" },
  slug = "synthetic-organization",
  ref = "abcdefghijklmnopqrst",
  root = "https://api.supabase.com/v1";
const org = { id: "synthetic-id", slug, name: "Synthetic organization" };
const region = {
  code: "us-east-1",
  name: "East US",
  type: "specific",
  provider: "AWS",
};
const wire = {
  ref,
  organization_slug: slug,
  name: "Synthetic project",
  region: "us-east-1",
  created_at: "2026-11-16T12:00:00Z",
  status: "ACTIVE_HEALTHY",
};
const healthy = provisioningHealthServices.map((name) => ({
  name,
  status: "ACTIVE_HEALTHY",
}));

it("bounds each operation deadline and accepts only detached scoped credentials", () => {
  expect(config({})).toEqual({ timeoutMs: 30000 });
  expect(config({ timeoutMs: 1 })).toEqual({ timeoutMs: 1 });
  expect(Object.isFrozen(config({}))).toBe(true);
  const input = { ...token },
    captured = credential(input);
  input.managementToken = "changed";
  expect(captured).toEqual(token);
  expect(Object.isFrozen(captured)).toBe(true);
});
it.each([
  null,
  { timeoutMs: 0 },
  { timeoutMs: 30001 },
  { timeoutMs: 1.5 },
  { arbitrary: true },
])("refuses invalid effect configuration (%#)", (value) =>
  expect(() => config(value)).toThrow(/^invalid_input$/),
);
it.each([
  null,
  {},
  { managementToken: "classic-token" },
  { managementToken: "sbp_fc\nsecret" },
  { managementToken: "sbp_fc " },
  { managementToken: "sbp_fc" + "x".repeat(8192) },
  { ...token, secretKey: "synthetic-secret" },
])(
  "refuses expanded or invalid transient credentials without echoing values (%#)",
  (value) => {
    expect(() => credential(value)).toThrow(/^invalid_input$/);
  },
);
it.each([
  [{ operation: "organizations" }, root + "/organizations"],
  [
    { operation: "organization", organizationSlug: slug },
    root + "/organizations/" + slug,
  ],
  [
    { operation: "regions", organizationSlug: slug },
    root + "/projects/available-regions?organization_slug=" + slug,
  ],
  [
    { operation: "projects", organizationSlug: slug, offset: 100, limit: 100 },
    root +
      "/organizations/" +
      slug +
      "/projects?offset=100&limit=100&sort=created_asc",
  ],
  [{ operation: "project", projectReference: ref }, root + "/projects/" + ref],
  [
    { operation: "health", projectReference: ref },
    root +
      "/projects/" +
      ref +
      "/health?services=auth%2Cdb%2Crest%2Cstorage%2Crealtime",
  ],
])("constructs only the current exact read contract (%#)", (input, url) => {
  const descriptor = request(input, token);
  expect(descriptor).toEqual({
    url,
    method: "GET",
    headers: {
      Authorization: "Bearer sbp_fc_synthetic_only",
      Accept: "application/json",
      "Cache-Control": "no-store",
    },
  });
  expect(Object.isFrozen(descriptor)).toBe(true);
  expect(Object.isFrozen(descriptor.headers)).toBe(true);
  expect(descriptor.url).not.toMatch(
    /sbp_|timeout_ms|desired_instance_size|statuses=/,
  );
});
it.each([
  {},
  null,
  { operation: "create" },
  { operation: "organizations", url: "https://foreign.example.test" },
  { operation: "organization", organizationSlug: "../../foreign" },
  { operation: "organization", organizationSlug: "evil?token=secret" },
  { operation: "project", projectReference: "A".repeat(20) },
  { operation: "project", projectReference: ref, method: "POST" },
  { operation: "health", projectReference: ref, timeout_ms: 5000 },
  { operation: "projects", organizationSlug: slug, offset: 0, limit: 101 },
])(
  "refuses arbitrary destinations, writes and unreviewed query fields (%#)",
  (value) => {
    expect(() => request(value, token)).toThrow(/^invalid_input$/);
  },
);
it("accepts the documented JSON response content type", () => {
  for (const type of [
    "application/json",
    "application/json; charset=utf-8",
    "APPLICATION/JSON;CHARSET=UTF-8",
  ])
    expect(response(200, type)).toBeUndefined();
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [404, "not_found"],
  [429, "retry_later"],
  [500, "retry_later"],
  [599, "retry_later"],
  [500.5, "capability_unavailable"],
  [600, "capability_unavailable"],
  [201, "capability_unavailable"],
  [302, "capability_unavailable"],
] as const)("maps status %s to a stable error", (status, code) =>
  expect(() => response(status, "application/json")).toThrow(code),
);
it.each([
  null,
  "",
  "text/html",
  "application/json; charset=latin1",
  "application/json; arbitrary=1",
])("refuses unexpected content types (%#)", (value) =>
  expect(() => response(200, value)).toThrow("capability_unavailable"),
);
it("projects organization metadata and preserves unknown plan separately from free", () => {
  const input = [{ ...org, billing: "private-info" }],
    result = organizations(input);
  expect(result).toEqual([org]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result[0])).toBe(true);
  input[0]!.name = "Changed";
  expect(result[0]!.name).toBe(org.name);
  expect(plan(slug, { ...org, plan: "free", billing: "private-info" })).toEqual(
    {
      organizationSlug: slug,
      organizationId: org.id,
      name: org.name,
      plan: "free",
    },
  );
  expect(plan(slug, org).plan).toBeNull();
  expect(Object.isFrozen(plan(slug, org))).toBe(true);
  expect(organizations([])).toEqual([]);
});
it.each([
  null,
  {},
  [{ ...org, slug: undefined }],
  [org, org],
  [org, { ...org, slug: "other" }],
])("rejects malformed and ambiguous organization lists (%#)", (value) => {
  expect(() => organizations(value)).toThrow("capability_unavailable");
});
it("refuses malformed organization plans and caller scope", () => {
  expect(() => plan("../other", org)).toThrow("capability_unavailable");
  expect(() => plan(slug, { ...org, plan: "unrecognized-plan" })).toThrow(
    "capability_unavailable",
  );
  expect(() => plan(slug, null)).toThrow("capability_unavailable");
});
it("projects discovered regions without embedding a permanent code list", () => {
  const input = {
      all: {
        specific: [
          region,
          { ...region, code: "future-region-1", status: "capacity" },
        ],
      },
      recommendations: {},
    },
    result = regions(slug, input);
  expect(result).toEqual({
    organizationSlug: slug,
    regions: [
      {
        code: "us-east-1",
        name: "East US",
        provider: "AWS",
        unavailableReason: null,
      },
      {
        code: "future-region-1",
        name: "East US",
        provider: "AWS",
        unavailableReason: "capacity",
      },
    ],
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.regions)).toBe(true);
  expect(Object.isFrozen(result.regions[0])).toBe(true);
  expect(regions(slug, { all: { specific: [] } }).regions).toEqual([]);
  input.all.specific[0]!.name = "Changed";
  expect(result.regions[0]!.name).toBe("East US");
});
it("rejects invalid region scopes, payloads and duplicate codes", () => {
  expect(() => regions("/foreign", { all: { specific: [] } })).toThrow(
    "capability_unavailable",
  );
  for (const value of [
    null,
    {},
    { all: { specific: [region, region] } },
    { all: { specific: [{ ...region, status: "invalid" }] } },
  ])
    expect(() => regions(slug, value)).toThrow("capability_unavailable");
});
it("correlates project identity before returning its status", () => {
  expect(project(ref, wire).identity.reference).toBe(ref);
  expect(() => project("invalid", wire)).toThrow("capability_unavailable");
  expect(() => project(ref, null)).toThrow("capability_unavailable");
  expect(() => project("b".repeat(20), wire)).toThrow("capability_unavailable");
});
it("requires exactly the requested services and authoritative status for readiness", () => {
  const result = health(
    healthy
      .toReversed()
      .map((service) => ({ ...service, healthy: false, error: "private" })),
  );
  expect(result).toEqual({ services: healthy, ready: true });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.services)).toBe(true);
  expect(Object.isFrozen(result.services[0])).toBe(true);
  for (const status of ["COMING_UP", "UNHEALTHY"])
    expect(
      health(healthy.map((service) => ({ ...service, status, healthy: true })))
        .ready,
    ).toBe(false);
  for (const value of [
    null,
    [],
    healthy.slice(1),
    [...healthy, healthy[0]],
    [...healthy.slice(1), healthy[1]],
    healthy.map((service) => ({ ...service, status: "NEW_STATE" })),
    healthy.map((service) => ({ ...service, name: "pg_bouncer" })),
  ])
    expect(() => health(value)).toThrow("capability_unavailable");
});

it("accepts empty-status acknowledgments only when that exact contract is requested", () => {
  expect(response(204, null, 204)).toBeUndefined();
  expect(response(204, "application/json", 204)).toBeUndefined();
  expect(() => response(200, "application/json", 204)).toThrow(
    "capability_unavailable",
  );
  expect(() => response(204, null)).toThrow("capability_unavailable");
});
