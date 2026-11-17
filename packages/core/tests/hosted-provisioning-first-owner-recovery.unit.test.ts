import { expect, it } from "vitest";
import {
  requireExactRetiredProvisioningFirstOwner as exact,
  requireProvisioningFirstOwnerSelection as selection,
  requireProvisioningFirstOwnerSelectionResult as selectionResult,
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

it("requires the entire selected archive, including its immutable retirement time", () => {
  expect(exact(retired(), retired())).toEqual(retired());
  for (const value of [
    { ...retired(), retiredAt: "2026-11-17T12:00:03.000Z" },
    { ...retired(), owner: { ...previous(), dispatched: false } },
  ])
    expect(() => exact(retired(), value)).toThrow("duplicate_request_mismatch");
});
it("selects only a previously dispatched different identity in the same setup", () => {
  expect(selection(next(), retired())).toEqual(retired());
  expect(() =>
    selection(next(), { ...retired(), owner: firstOwnerRecord() }),
  ).toThrow("recovery_required");
  expect(() => selection(previous(), retired())).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    selection(
      { ...dispatch(next()), provisionedAt: "2026-11-17T12:00:03.000Z" },
      retired(),
    ),
  ).toThrow("recovery_required");
  for (const value of [
    { ...next(), instanceId: "00000000-0000-4000-8000-000000000099" },
    { ...next(), userId: previous().userId },
    {
      ...next(),
      intent: {
        ...nextIntent(),
        originId: "00000000-0000-4000-8000-000000000099",
      },
    },
  ])
    expect(() => selection(value, retired())).toThrow(
      "duplicate_request_mismatch",
    );
});
it("binds selected completion to both archives and the exact completed identity", () => {
  const current = { ...previous(), provisionedAt: "2026-11-17T12:00:03.000Z" },
    superseded = {
      ...retired(),
      owner: next(),
      retiredAt: "2026-11-17T12:00:03.000Z",
    },
    value = selectionResult(next(), retired(), superseded, retired(), current);
  expect(value).toEqual({ retired: superseded, selected: retired(), current });
  expect(Object.isFrozen(value)).toBe(true);
  expect(() =>
    selectionResult(next(), retired(), superseded, retired(), previous()),
  ).toThrow("recovery_required");
  expect(() =>
    selectionResult(next(), retired(), superseded, retired(), {
      ...current,
      userId: next().userId,
    }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    selectionResult(
      next(),
      retired(),
      superseded,
      { ...retired(), retiredAt: "2026-11-17T12:00:04.000Z" },
      current,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    selectionResult(
      dispatch(next()),
      retired(),
      superseded,
      retired(),
      current,
    ),
  ).toThrow("duplicate_request_mismatch");
});
