import { expect, it } from "vitest";
import {
  provisioningCreationReview as review,
  parseProvisioningCreationApproval as parse,
  requireProvisioningCreationApproval as requireApproval,
} from "../src/hosted-provisioning-review.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const organization = {
  organizationSlug: intent.organizationSlug,
  organizationId: "synthetic-id",
  name: "Synthetic organization",
  plan: "free",
};
const region = {
  code: intent.region,
  name: "East US",
  provider: "AWS",
  unavailableReason: null,
};
const regions = {
  organizationSlug: intent.organizationSlug,
  regions: [{ ...region, code: "us-west-1" }, region],
};
const approval = () => ({
  review: review(intent, organization, regions),
  acceptOrganizationPlan: true,
});

it("captures a detached deeply frozen review of the selected current organization and region", () => {
  const input = structuredClone({ intent, organization, regions });
  const result = review(input.intent, input.organization, input.regions);
  input.intent.groupName = "Changed";
  input.organization.name = "Changed";
  input.regions.regions[1]!.name = "Changed";
  expect(result).toEqual({ intent, organization, region });
  for (const value of [
    result,
    result.intent,
    result.organization,
    result.region,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(requireApproval(approval(), result)).toEqual(result);
  expect(Object.isFrozen(parse(approval()))).toBe(true);
});
it.each(["free", "pro", "team", "enterprise", "platform"])(
  "requires explicit acceptance for the known %s plan without imposing a product quota",
  (plan) => {
    const current = review(intent, { ...organization, plan }, regions);
    expect(
      requireApproval(
        { review: current, acceptOrganizationPlan: true },
        current,
      ),
    ).toEqual(current);
    expect(() =>
      parse({ review: current, acceptOrganizationPlan: false }),
    ).toThrow("invalid_input");
  },
);
it("shows unknown plans but does not treat accepting an unknown plan as permission to create", () => {
  const current = review(intent, { ...organization, plan: null }, regions);
  expect(current.organization.plan).toBeNull();
  expect(() =>
    parse({ review: current, acceptOrganizationPlan: true }),
  ).toThrow("capability_unavailable");
});
it.each([
  [null, regions],
  [organization, null],
  [{ ...organization, organizationSlug: "other" }, regions],
  [organization, { ...regions, organizationSlug: "other" }],
  [organization, { ...regions, regions: [] }],
  [organization, { ...regions, regions: [region, region] }],
  [
    organization,
    { ...regions, regions: [{ ...region, unavailableReason: "capacity" }] },
  ],
  [
    organization,
    { ...regions, regions: [{ ...region, unavailableReason: "other" }] },
  ],
  [organization, { ...regions, regions: [{ ...region, provider: "unknown" }] }],
  [{ ...organization, private: "unaccepted" }, regions],
])(
  "refuses unavailable, malformed or cross-organization selection %#",
  (org, discovered) => {
    expect(() => review(intent, org, discovered)).toThrow(
      "capability_unavailable",
    );
  },
);
it.each([
  { organization: { ...organization, organizationId: "replaced" } },
  { organization: { ...organization, plan: "pro" } },
  { organization: { ...organization, name: "Renamed" } },
  { intent: { ...intent, buildId: "b".repeat(64) } },
  { region: { ...region, provider: "AWS_NIMBUS" } },
])("invalidates a changed reviewed selection %#", (change) => {
  expect(() =>
    requireApproval(approval(), { ...approval().review, ...change }),
  ).toThrow("duplicate_request_mismatch");
});
it.each([
  null,
  {
    ...approval().review,
    organization: { ...organization, organizationSlug: "other" },
  },
  { ...approval().review, region: { ...region, code: "us-west-1" } },
  {
    ...approval().review,
    region: { ...region, unavailableReason: "capacity" },
  },
])("rejects an invalid reviewed or refreshed value %#", (current) => {
  expect(() =>
    parse({ review: current, acceptOrganizationPlan: true }),
  ).toThrow("invalid_input");
  expect(() => requireApproval(approval(), current)).toThrow(
    "capability_unavailable",
  );
});
