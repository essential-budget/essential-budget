import { expect, it } from "vitest";
import {
  createProvisioningFirstOwnerIntent as create,
  parseProvisioningFirstOwnerIntent as parseIntent,
  parseProvisioningFirstOwnerRecord as parseRecord,
  requireProvisioningFirstOwnerOriginal as original,
  requireProvisioningFirstOwnerIntent as requireIntent,
  mergeProvisioningFirstOwnerRecords as merge,
  provisioningFirstOwnerAction as action,
  markProvisioningFirstOwnerDispatched as dispatch,
} from "../src/hosted-provisioning-first-owner.js";
const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: setup.organizationSlug,
  name: "essential-budget-" + setup.runId,
  region: setup.region,
  createdAt: setup.requestedAt,
};
const record = { format: 1, intent: setup, dispatched: true, project };
const remote = {
  format: 1,
  originId: "00000000-0000-4000-8000-000000000002",
  createdAt: setup.requestedAt,
  intent: setup,
  project,
};
const request = {
  requestId: "00000000-0000-4000-8000-000000000003",
  email: " Owner@Example.Invalid ",
  origin: remote,
  record,
};
const intent = () => create(request, setup.buildId);
const reserved = () => ({
  format: 1,
  intent: intent(),
  instanceId: "00000000-0000-4000-8000-000000000005",
  dispatched: false,
  userId: "00000000-0000-4000-8000-000000000004",
  createdAt: "2026-11-17T12:00:01.000Z",
  provisionedAt: null,
});
const completed = () => ({
  ...reserved(),
  dispatched: true,
  provisionedAt: "2026-11-17T12:00:02.000Z",
});
it("captures the deliberate normalized email and exact original without choosing an Auth user", () => {
  const input = structuredClone(request),
    value = create(input, setup.buildId);
  expect(value).toEqual({
    requestId: request.requestId,
    email: "owner@example.invalid",
    originId: remote.originId,
    originCreatedAt: remote.createdAt,
    setup,
    project,
  });
  expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(value.setup)).toBe(true);
  expect(Object.isFrozen(value.project)).toBe(true);
  input.email = "changed@example.invalid";
  input.record.intent.groupName = "changed";
  expect(value.email).toBe("owner@example.invalid");
  expect(value.setup.groupName).toBe(setup.groupName);
  expect(value).not.toHaveProperty("userId");
});
it("refuses malformed or secret-bearing creation input", () => {
  for (const input of [
    null,
    {},
    { ...request, requestId: "invalid" },
    { ...request, email: "invalid" },
    { ...request, password: "private" },
    { ...request, userId: reserved().userId },
  ])
    expect(() => create(input, setup.buildId)).toThrow(/^invalid_input$/);
  expect(() => create(request, "c".repeat(64))).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    create(
      { ...request, origin: { ...remote, intent: null, project: null } },
      setup.buildId,
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("requires canonical strict durable intent and matching project identity", () => {
  expect(parseIntent(intent())).toEqual(intent());
  for (const input of [
    null,
    { ...intent(), email: "Owner@example.invalid" },
    { ...intent(), email: " owner@example.invalid" },
    { ...intent(), project: { ...project, name: "different" } },
    { ...intent(), passwordDigest: "a".repeat(64) },
  ])
    expect(() => parseIntent(input)).toThrow("invalid_input");
});
it("reads a frozen server-reserved record without accepting password material or non-v4 Auth IDs", () => {
  const value = parseRecord(reserved());
  expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(value.intent)).toBe(true);
  expect(action(value)).toBe("claim-auth");
  expect(action(dispatch(value))).toBe("reconcile-auth");
  expect(action(completed())).toBe("verify-access");
  for (const input of [
    null,
    {},
    { ...reserved(), userId: "00000000-0000-7000-8000-000000000004" },
    { ...reserved(), createdAt: "bad" },
    { ...reserved(), provisionedAt: undefined },
    { ...reserved(), password: "private" },
    { ...completed(), dispatched: false },
    { ...reserved(), authResponse: { password: "private" } },
  ])
    expect(() => parseRecord(input)).toThrow("invalid_input");
});
it("binds the first-owner intention to current original, setup, project and build", () => {
  expect(original(remote, record, intent(), setup.buildId)).toEqual(intent());
  for (const changed of [
    { ...intent(), originId: "00000000-0000-4000-8000-000000000009" },
    { ...intent(), originCreatedAt: "2026-11-17T12:00:01.000Z" },
    { ...intent(), setup: { ...setup, groupName: "Different group" } },
    {
      ...intent(),
      project: { ...project, createdAt: "2026-11-17T12:00:01.000Z" },
    },
  ])
    expect(() => original(remote, record, changed, setup.buildId)).toThrow(
      "duplicate_request_mismatch",
    );
  expect(() => original(remote, record, intent(), "c".repeat(64))).toThrow(
    "duplicate_request_mismatch",
  );
});
it("correlates every reservation with the complete immutable intent", () => {
  expect(requireIntent(reserved(), intent())).toEqual(reserved());
  for (const changed of [
    { ...intent(), requestId: "00000000-0000-4000-8000-000000000009" },
    { ...intent(), email: "different@example.invalid" },
  ])
    expect(() => requireIntent(reserved(), changed)).toThrow(
      "duplicate_request_mismatch",
    );
});
it("preserves confirmed historical provisioning through stale reads in either order", () => {
  expect(merge(reserved(), reserved())).toEqual(reserved());
  expect(merge(reserved(), completed())).toEqual(completed());
  expect(merge(completed(), reserved())).toEqual(completed());
  expect(merge(completed(), completed())).toEqual(completed());
  expect(action(merge(completed(), reserved()))).toBe("verify-access");
});
it("refuses replacement of the reserved identity, creation time or committed history", () => {
  for (const changed of [
    { ...reserved(), instanceId: "00000000-0000-4000-8000-000000000009" },
    { ...reserved(), userId: "00000000-0000-4000-8000-000000000009" },
    { ...reserved(), createdAt: "2026-11-17T12:00:02.000Z" },
    { ...completed(), provisionedAt: "2026-11-17T12:00:03.000Z" },
  ])
    expect(() => merge(completed(), changed)).toThrow(
      "duplicate_request_mismatch",
    );
});

it("requires one durable creation attempt and never clears it through stale recovery", () => {
  const claimed = dispatch(reserved());
  expect(claimed.dispatched).toBe(true);
  expect(() => dispatch(claimed)).toThrow("duplicate_request_mismatch");
  expect(merge(reserved(), claimed)).toEqual(claimed);
  expect(merge(claimed, reserved())).toEqual(claimed);
  expect(merge(claimed, completed())).toEqual(completed());
  expect(merge(completed(), claimed)).toEqual(completed());
});
