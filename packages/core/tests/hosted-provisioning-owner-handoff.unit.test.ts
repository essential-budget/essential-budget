import { expect, it } from "vitest";
import {
  requireProvisioningOwnerChoice as choice,
  provisioningOwnerHandoff as handoff,
  parseProvisioningOwnerHandoff as parse,
  requireProvisioningOwnerAccess as access,
  requireProvisioningOwnerConnection as selected,
  provisioningOwnerRecoveryStep as step,
  provisioningOwnerRecoverySteps as steps,
} from "../src/hosted-provisioning-owner-handoff.js";
import { createProvisioningFirstOwnerIntent } from "../src/hosted-provisioning-first-owner.js";
import { errorRetryable, platformError } from "../src/errors.js";
import { DomainError, domainErrorCodeSchema } from "../src/primitives.js";
const uuid = (index: number) =>
  "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
const setup = {
  runId: uuid(1),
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
const origin = {
  format: 1,
  originId: uuid(2),
  createdAt: setup.requestedAt,
  intent: setup,
  project,
};
const owner = () => ({
  format: 1,
  intent: createProvisioningFirstOwnerIntent(
    { requestId: uuid(3), email: "owner@example.invalid", origin, record },
    setup.buildId,
  ),
  instanceId: uuid(5),
  userId: uuid(4),
  dispatched: true,
  createdAt: setup.requestedAt,
  provisionedAt: setup.requestedAt,
});
const connection = () => ({
  id: origin.originId,
  name: setup.groupName,
  projectReference: project.reference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
});
const ready = () => ({
  state: "ready",
  mode: "hosted",
  instanceId: uuid(5),
  user: { id: uuid(4), email: "owner@example.invalid" },
  instanceRole: "administrator",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
});
const value = () => handoff(connection(), owner(), "accepted");
it("captures a deliberate owner choice against the exact selected project and build", () => {
  const source = structuredClone(record),
    intent = { ...owner().intent },
    result = choice(source, intent, setup.buildId);
  expect(result).toEqual({ record, intent: owner().intent });
  expect(Object.isFrozen(result)).toBe(true);
  source.intent.groupName = "changed";
  intent.email = "changed@example.invalid";
  expect(result.record.intent.groupName).toBe(setup.groupName);
  expect(result.intent.email).toBe("owner@example.invalid");
  expect(() => choice(record, owner().intent, "b".repeat(64))).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    choice(
      { ...record, intent: { ...setup, groupName: "different" } },
      owner().intent,
      setup.buildId,
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("refuses missing project identity and malformed or secret-bearing choices", () => {
  for (const input of [
    null,
    { ...record, project: null },
    { ...record, dispatched: false },
  ])
    expect(() => choice(input, owner().intent, setup.buildId)).toThrow(
      "invalid_input",
    );
  expect(() =>
    choice(record, { ...owner().intent, password: "private" }, setup.buildId),
  ).toThrow("invalid_input");
});
it("projects only immutable public sign-in expectations for all historical password outcomes", () => {
  for (const outcome of ["accepted", "unchanged", "uncertain"] as const) {
    const input = connection(),
      completed = { ...owner(), intent: { ...owner().intent } },
      result = handoff(input, completed, outcome);
    expect(result).toEqual({
      format: 1,
      state: "sign-in-required",
      connection: input,
      requestId: completed.intent.requestId,
      instanceId: completed.instanceId,
      userId: completed.userId,
      email: completed.intent.email,
      passwordOutcome: outcome,
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.connection)).toBe(true);
    input.name = "changed";
    completed.intent.email = "changed@example.invalid";
    expect(result.connection.name).toBe(setup.groupName);
    expect(result.email).toBe("owner@example.invalid");
    expect(result).not.toHaveProperty("password");
  }
});
it("cannot hand off an uncompleted reservation or mismatched connection", () => {
  expect(() =>
    handoff(connection(), { ...owner(), provisionedAt: null }, "unchanged"),
  ).toThrow("recovery_required");
  for (const change of [
    { id: uuid(9) },
    { projectReference: "b".repeat(20) },
    { name: "Different group" },
  ])
    expect(() =>
      handoff({ ...connection(), ...change }, owner(), "accepted"),
    ).toThrow("duplicate_request_mismatch");
});
it("requires a strict canonical nonsecret handoff shape", () => {
  expect(parse(value())).toEqual(value());
  for (const input of [
    null,
    {},
    { ...value(), state: "ready" },
    { ...value(), email: "Owner@example.invalid" },
    { ...value(), passwordOutcome: "confirmed" },
    { ...value(), password: "private" },
    { ...value(), secretKey: "private" },
    { ...value(), connection: { ...connection(), secretKey: "private" } },
  ])
    expect(() => parse(input)).toThrow("invalid_input");
});
it("binds a handoff to its exact selected connection before any credential is used", () => {
  const input = connection(),
    result = selected(value(), input);
  expect(result).toEqual({ handoff: value(), connection: connection() });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.connection)).toBe(true);
  input.name = "changed";
  expect(result.connection.name).toBe(setup.groupName);
  for (const change of [
    { id: uuid(9) },
    { projectReference: "b".repeat(20) },
    { publishableKey: "sb_publishable_" + "q".repeat(32) },
    { name: "Changed" },
  ])
    expect(() => selected(value(), { ...connection(), ...change })).toThrow(
      "duplicate_request_mismatch",
    );
  for (const input of [null, {}, { ...value(), password: "private" }])
    expect(() => selected(input, connection())).toThrow("invalid_input");
});
it("requires actual hosted administrator bootstrap while allowing an email change on the same identity", () => {
  const result = access(value(), connection(), ready());
  expect(result).toEqual({
    connectionId: origin.originId,
    projectReference: project.reference,
    instanceId: uuid(5),
    userId: uuid(4),
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(
    access(value(), connection(), {
      ...ready(),
      user: { id: uuid(4), email: "changed@example.invalid" },
    }),
  ).toEqual(result);
});
it("cannot substitute another selected connection even when restored entity IDs match", () => {
  for (const change of [
    { id: uuid(9) },
    { projectReference: "b".repeat(20) },
    { publishableKey: "sb_publishable_" + "q".repeat(32) },
    { name: "Changed" },
  ])
    expect(() =>
      access(value(), { ...connection(), ...change }, ready()),
    ).toThrow("duplicate_request_mismatch");
});
it("malformed and local bootstrap cannot establish hosted setup access", () => {
  for (const input of [
    null,
    {},
    { ...ready(), mode: "local" },
    { state: "setup-required", mode: "local", instanceId: uuid(5) },
  ])
    expect(() => access(value(), connection(), input)).toThrow(
      "capability_unavailable",
    );
});
it("current membership absence or administrator loss is denied despite historical completion", () => {
  for (const input of [
    {
      state: "membership-required",
      mode: "hosted",
      instanceId: uuid(5),
      userId: uuid(4),
    },
    { ...ready(), instanceRole: "member" },
  ])
    expect(() => access(value(), connection(), input)).toThrow("denied");
});
it("a different current instance or user cannot satisfy the selected owner expectation", () => {
  for (const input of [
    { ...ready(), instanceId: uuid(9) },
    { ...ready(), user: { ...ready().user, id: uuid(9) } },
    {
      state: "membership-required",
      mode: "hosted",
      instanceId: uuid(9),
      userId: uuid(4),
    },
    {
      state: "membership-required",
      mode: "hosted",
      instanceId: uuid(5),
      userId: uuid(9),
    },
  ])
    expect(() => access(value(), connection(), input)).toThrow(
      "duplicate_request_mismatch",
    );
});

it("separates sign-in, retry, mismatch and removed access for guided recovery", () => {
  expect(step(platformError("unauthenticated"))).toBe("sign-in");
  expect(step(platformError("retry_later"))).toBe("retry");
  expect(step(platformError("duplicate_request_mismatch"))).toBe("mismatch");
  expect(step(platformError("denied"))).toBe("access-removed");
  expect(step(platformError("capability_unavailable"))).toBe("unavailable");
  expect(step(platformError("invalid_input"))).toBe("unavailable");
  // A superseded operation shows nothing.
  expect(step(platformError("cancelled"))).toBeNull();
});
it("offers every retryable code as a retry and never presents one as lost access", () => {
  const codes = domainErrorCodeSchema.options;
  const retryable = codes.filter(errorRetryable);
  expect(retryable.length).toBeGreaterThan(0);
  for (const code of retryable) expect(step(platformError(code))).toBe("retry");
  for (const code of codes) {
    const result = step(platformError(code));
    if (result !== null) expect(steps).toContain(result);
    expect(result === "retry").toBe(errorRetryable(code));
  }
});
it("maps every domain code to exactly its documented step", () => {
  const named: Partial<Record<string, ReturnType<typeof step>>> = {
    cancelled: null,
    unauthenticated: "sign-in",
    duplicate_request_mismatch: "mismatch",
    denied: "access-removed",
  };
  for (const code of domainErrorCodeSchema.options) {
    const expected = errorRetryable(code)
      ? "retry"
      : code in named
        ? named[code]
        : "unavailable";
    expect([code, step(platformError(code))]).toEqual([code, expected]);
  }
  // No retryable code is also a named row, so the table has no hidden precedence.
  expect(
    domainErrorCodeSchema.options.filter(
      (code) => errorRetryable(code) && code in named,
    ),
  ).toEqual([]);
});
it("treats an unrecognized failure as retryable, never as removed access", () => {
  for (const input of [
    null,
    undefined,
    "denied",
    new Error("Synthetic"),
    new DomainError("denied"),
    { code: "denied" },
    { ...platformError("denied"), retryable: true },
  ])
    expect(step(input)).toBe("retry");
});
