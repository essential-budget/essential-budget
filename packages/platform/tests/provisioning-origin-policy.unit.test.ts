import { expect, it } from "vitest";
import { parseProvisioningOrigin } from "@essential-budget/core/hosted-provisioning-origin";
import {
  provisioningOriginReadRequest as read,
  provisioningOriginClaimRequest as claim,
  provisioningOriginClaimResult as result,
} from "../src/provisioning-origin-policy.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../src/provisioning-origin-sql.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Family's group; $1 stays data",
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
  created_at: intent.requestedAt,
  intent: null,
  project: null,
};
const origin = parseProvisioningOrigin([wire]),
  credential = { managementToken: "sbp_fc_synthetic_only" };

it("binds all claim data through parameters while keeping initializer and queries build-owned", () => {
  const request = claim(origin, record, credential);
  expect(request).toMatchObject({
    method: "POST",
    url:
      "https://api.supabase.com/v1/projects/" +
      project.reference +
      "/database/query",
    headers: {
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
  expect(JSON.parse(request.body)).toEqual({
    query: provisioningOriginClaim,
    parameters: [
      origin.originId,
      JSON.stringify(intent),
      JSON.stringify(project),
    ],
    read_only: false,
    disable_statement_timeout: false,
  });
  expect(JSON.parse(read(record, credential).body)).toEqual({
    query: provisioningOriginRead,
    parameters: [],
    read_only: true,
    disable_statement_timeout: false,
  });
  expect(provisioningOriginInitializer.length).toBeLessThanOrEqual(1024);
  expect(provisioningOriginInitializer).not.toContain(intent.runId);
  expect(provisioningOriginClaim).not.toContain(intent.groupName);
  expect(Object.isFrozen(request)).toBe(true);
  expect(Object.isFrozen(request.headers)).toBe(true);
  expect(result(origin, record, [{ ...wire, intent, project }])).toEqual({
    ...origin,
    intent,
    project,
  });
});
it("refuses a competing empty claim result and malformed service response", () => {
  expect(() => result(origin, record, [])).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => result(origin, record, null)).toThrow("capability_unavailable");
});
it("requires an observed project and exact public origin without caller SQL fields", () => {
  expect(() => read({ ...record, project: null }, credential)).toThrow(
    "invalid_input",
  );
  expect(() =>
    claim({ ...origin, query: "unaccepted" }, record, credential),
  ).toThrow("invalid_input");
});
