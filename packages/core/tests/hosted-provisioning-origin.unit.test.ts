import { expect, it } from "vitest";
import {
  parseProvisioningOrigin as parse,
  provisioningMigrationOrigin as migrationOrigin,
  provisioningOriginClaimInput as claim,
  requireProvisioningOriginClaim as requireClaim,
} from "../src/hosted-provisioning-origin.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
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
const wire = {
  format: 1,
  origin_id: "00000000-0000-4000-8000-000000000002",
  created_at: "2026-11-16T13:00:00.123456+01:00",
  intent: null,
  project: null,
};
const remote = () => parse([wire]);
const observed = { ...wire, intent, project };

it("normalizes an independent server origin and detaches/freeze its public claim", () => {
  const input = structuredClone(observed),
    origin = parse([input]);
  expect(origin).toEqual({
    format: 1,
    originId: wire.origin_id,
    createdAt: "2026-11-16T12:00:00.123Z",
    intent,
    project,
  });
  input.intent.groupName = "Changed";
  expect(origin.intent!.groupName).toBe(intent.groupName);
  for (const value of [origin, origin.intent, origin.project])
    expect(Object.isFrozen(value)).toBe(true);
  expect(claim(remote(), record)).toEqual({ origin: remote(), record });
  expect(claim(origin, record)).toEqual({ origin, record });
  expect(requireClaim(remote(), record, [observed])).toEqual(origin);
  expect(requireClaim(origin, record, [observed])).toEqual(origin);
  expect(Object.isFrozen(claim(origin, record))).toBe(true);
});
it.each([
  [],
  null,
  [wire, wire],
  [{ ...wire, private: "unaccepted" }],
  [{ ...wire, created_at: "0000-01-01T00:00:00Z" }],
  [{ ...wire, intent }],
  [{ ...wire, project }],
  [{ ...observed, project: { ...project, region: "us-west-1" } }],
])("refuses malformed, partial and unrelated remote claims %#", (input) => {
  expect(() => parse(input)).toThrow("capability_unavailable");
});
it.each([
  [null, record],
  [remote(), { ...record, dispatched: false, project: null }],
  [remote(), { ...record, project: null }],
])(
  "requires a valid origin and an observed original project %#",
  (origin, input) => {
    expect(() => claim(origin, input)).toThrow("invalid_input");
  },
);
it.each([
  { ...observed, intent: { ...intent, buildId: "b".repeat(64) } },
  { ...observed, project: { ...project, reference: "bcdefghijklmnopqrstu" } },
])(
  "refuses a remote claim already bound to another build or project %#",
  (input) => {
    expect(() => claim(parse([input]), record)).toThrow(
      "duplicate_request_mismatch",
    );
  },
);
it.each([
  { ...observed, origin_id: "00000000-0000-4000-8000-000000000003" },
  { ...observed, created_at: "2026-11-16T12:00:01.000Z" },
  wire,
  { ...observed, intent: { ...intent, buildId: "b".repeat(64) } },
  { ...observed, project: { ...project, reference: "bcdefghijklmnopqrstu" } },
])("refuses an unclaimed, replaced or unrelated acknowledgment %#", (input) => {
  expect(() => requireClaim(remote(), record, [input])).toThrow(
    "duplicate_request_mismatch",
  );
});

it("binds initial migration to a complete original claim and the release build", () => {
  const original = parse([observed]);
  expect(migrationOrigin(original, record, intent.buildId)).toEqual(original);
  expect(() => migrationOrigin(remote(), record, intent.buildId)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => migrationOrigin(original, record, "b".repeat(64))).toThrow(
    "duplicate_request_mismatch",
  );
});
