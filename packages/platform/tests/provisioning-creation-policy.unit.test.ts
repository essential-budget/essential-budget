import { expect, it } from "vitest";
import { provisioningOriginInitializer } from "../src/provisioning-origin-sql.js";
import {
  provisioningCreationRequest as request,
  provisioningCreationResult as result,
} from "../src/provisioning-creation-policy.js";
import { requireProvisioningManagementResponse } from "../src/provisioning-management-policy.js";
const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const claim = { format: 1, intent, dispatched: true, project: null };
const token = { managementToken: "sbp_fc_synthetic_only" },
  password = "1".repeat(64);
const wire = {
  ref: "abcdefghijklmnopqrst",
  organization_slug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  created_at: intent.requestedAt,
  status: "COMING_UP",
};

it("uses the exact claimed intent and transient secrets without size, billing, HA or retry fields", () => {
  const value = request(claim, token, password);
  expect(value).toEqual({
    url: "https://api.supabase.com/v1/projects",
    method: "POST",
    headers: {
      Authorization: "Bearer sbp_fc_synthetic_only",
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify({
      name: wire.name,
      organization_slug: intent.organizationSlug,
      region_selection: { type: "specific", code: intent.region },
      db_pass: password,
      db_sql: provisioningOriginInitializer,
    }),
  });
  expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(value.headers)).toBe(true);
  expect(result(claim, { ...wire, database: "private" })).toEqual({
    identity: {
      reference: wire.ref,
      organizationSlug: intent.organizationSlug,
      name: wire.name,
      region: intent.region,
      createdAt: intent.requestedAt,
    },
    status: "COMING_UP",
  });
  expect(() =>
    requireProvisioningManagementResponse(201, "application/json", 201),
  ).not.toThrow();
  expect(() =>
    requireProvisioningManagementResponse(200, "application/json", 201),
  ).toThrow("capability_unavailable");
});
it.each([
  [{ ...claim, dispatched: false }, password],
  [{ ...claim, project: result(claim, wire).identity }, password],
  [claim, "short"],
  [claim, "A".repeat(64)],
  [claim, null],
])(
  "rejects an unclaimed, already observed or malformed creation request %#",
  (record, secret) => {
    expect(() => request(record, token, secret)).toThrow("invalid_input");
  },
);
it.each([
  null,
  { ...wire, name: "existing-project" },
  { ...wire, organization_slug: "other" },
  { ...wire, region: "us-west-1" },
  { ...wire, status: "REMOVED" },
  { ...wire, status: "UNRECOGNIZED" },
])("refuses unrelated, removed or malformed creation responses %#", (value) => {
  expect(() => result(claim, value)).toThrow("capability_unavailable");
});
it("refuses an unclaimed or previously observed response", () => {
  expect(() => result({ ...claim, dispatched: false }, wire)).toThrow(
    "capability_unavailable",
  );
  expect(() =>
    result({ ...claim, project: result(claim, wire).identity }, wire),
  ).toThrow("capability_unavailable");
});
