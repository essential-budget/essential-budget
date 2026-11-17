import { expect, it } from "vitest";
import {
  parseRetiredProvisioningFirstOwner as parse,
  requireProvisioningFirstOwnerReplacement as replacement,
  requireRetiredProvisioningFirstOwner as requireRetired,
  requireProvisioningFirstOwnerReplacementResult as result,
} from "../src/hosted-provisioning-first-owner-recovery.js";
import { markProvisioningFirstOwnerDispatched as dispatch } from "../src/hosted-provisioning-first-owner.js";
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
const firstOwnerIntent = () => ({
  requestId: "00000000-0000-4000-8000-000000000003",
  originId: "00000000-0000-4000-8000-000000000002",
  originCreatedAt: setup.requestedAt,
  setup,
  project,
  email: "owner@example.invalid",
});
const firstOwnerRecord = () => ({
  format: 1 as const,
  intent: firstOwnerIntent(),
  instanceId: "00000000-0000-4000-8000-000000000005",
  dispatched: false,
  userId: "00000000-0000-4000-8000-000000000004",
  createdAt: "2026-11-17T12:00:01.000Z",
  provisionedAt: null,
});
const previous = () => dispatch(firstOwnerRecord());
const nextIntent = () => ({
  ...firstOwnerIntent(),
  requestId: "00000000-0000-4000-8000-000000000009",
  email: "corrected@example.invalid",
});
const retired = () => ({
  format: 1,
  owner: previous(),
  retiredAt: "2026-11-17T12:00:02.000Z",
});
const next = () => ({
  ...firstOwnerRecord(),
  intent: nextIntent(),
  userId: "00000000-0000-4000-8000-000000000010",
  createdAt: "2026-11-17T12:00:02.000Z",
});
it("parses only immutable uncompleted retirement history without secret-bearing fields", () => {
  const value = parse(retired());
  expect(value).toEqual(retired());
  expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(value.owner)).toBe(true);
  for (const value of [
    null,
    {},
    { ...retired(), format: 2 },
    { ...retired(), retiredAt: "yesterday" },
    { ...retired(), password: "private" },
    {
      ...retired(),
      owner: { ...previous(), provisionedAt: "2026-11-17T12:00:01.000Z" },
    },
  ])
    expect(() => parse(value)).toThrow(/^invalid_input$/);
});
it("permits a deliberately new request in the same setup, before or after an unconfirmed dispatch", () => {
  expect(replacement(previous(), nextIntent())).toEqual(nextIntent());
  expect(replacement(firstOwnerRecord(), nextIntent())).toEqual(nextIntent());
  expect(
    replacement(previous(), { ...nextIntent(), email: previous().intent.email })
      .email,
  ).toBe(previous().intent.email);
});
it("refuses to retire completed first-owner history or reset its original request", () => {
  expect(() =>
    replacement(
      { ...previous(), provisionedAt: "2026-11-17T12:00:02.000Z" },
      nextIntent(),
    ),
  ).toThrow("recovery_required");
  expect(() => replacement(previous(), firstOwnerIntent())).toThrow(
    "duplicate_request_mismatch",
  );
});
it("binds replacement to exact original nonce, time and setup/project identity", () => {
  for (const value of [
    { ...nextIntent(), originId: "00000000-0000-4000-8000-000000000099" },
    { ...nextIntent(), originCreatedAt: "2026-11-17T12:00:01.000Z" },
    {
      ...nextIntent(),
      setup: { ...nextIntent().setup, groupName: "Different group" },
    },
    {
      ...nextIntent(),
      project: {
        ...nextIntent().project,
        createdAt: "2026-11-17T12:00:01.000Z",
      },
    },
  ])
    expect(() => replacement(previous(), value)).toThrow(
      "duplicate_request_mismatch",
    );
});
it("retirement retains newer dispatch knowledge but refuses regressed or foreign identity history", () => {
  expect(requireRetired(firstOwnerRecord(), retired())).toEqual(retired());
  expect(() =>
    requireRetired(previous(), { ...retired(), owner: firstOwnerRecord() }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    requireRetired(previous(), {
      ...retired(),
      owner: { ...previous(), userId: "00000000-0000-4000-8000-000000000099" },
    }),
  ).toThrow("duplicate_request_mismatch");
});
it("binds committed replacement to archive and a different server-reserved Auth identity", () => {
  const value = result(previous(), nextIntent(), retired(), next());
  expect(value).toEqual({ retired: retired(), current: next() });
  expect(Object.isFrozen(value)).toBe(true);
  expect(() =>
    result(previous(), nextIntent(), retired(), {
      ...next(),
      userId: previous().userId,
    }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    result(previous(), nextIntent(), retired(), {
      ...next(),
      instanceId: "00000000-0000-4000-8000-000000000099",
    }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    result(previous(), nextIntent(), retired(), {
      ...next(),
      intent: { ...nextIntent(), email: "other@example.invalid" },
    }),
  ).toThrow("duplicate_request_mismatch");
});
it("observed later progress on the replacement remains recovery evidence, never another reservation", () => {
  const progressed = dispatch(next());
  expect(
    result(previous(), nextIntent(), retired(), progressed).current.dispatched,
  ).toBe(true);
  const completed = {
    ...progressed,
    provisionedAt: "2026-11-17T12:00:03.000Z",
  };
  expect(
    result(previous(), nextIntent(), retired(), completed).current,
  ).toEqual(completed);
});
