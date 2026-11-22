import { expect, it } from "vitest";
import { markProvisioningFirstOwnerDispatched as dispatch } from "@essential-budget/core/hosted-provisioning-first-owner";
import {
  provisioningFirstOwnerPassword as password,
  provisioningFirstOwnerAuthCreation as creation,
  matchesProvisioningFirstOwnerAuth as matches,
  provisioningFirstOwnerAuthFailure as failure,
  provisioningFirstOwnerResult as result,
} from "../src/server/provisioning-first-owner-auth-policy.js";
import { firstOwnerRecord } from "./provisioning-first-owner-fixture.js";
const saved = () => dispatch(firstOwnerRecord());
function user() {
  const owner = saved();
  return {
    id: owner.userId,
    email: owner.intent.email,
    role: "authenticated",
    email_confirmed_at: "2026-11-17T12:00:02Z",
    app_metadata: creation(owner, "synthetic password").app_metadata,
  };
}
it("captures optional transient password input without normalizing or exposing invalid material", () => {
  expect(password(undefined)).toBeUndefined();
  expect(password("  Exact synthetic password  ")).toBe(
    "  Exact synthetic password  ",
  );
  expect(password("x")).toBe("x");
  expect(password("x".repeat(1024))).toHaveLength(1024);
  for (const input of [null, {}, "", "x".repeat(1025)])
    expect(() => password(input)).toThrow(/^invalid_input$/);
});
it("builds only the original confirmed account and private immutable marker", () => {
  const owner = saved(),
    body = creation(owner, "synthetic password");
  expect(body).toEqual({
    id: owner.userId,
    email: "owner@example.invalid",
    password: "synthetic password",
    email_confirm: true,
    app_metadata: {
      essential_budget_setup_owner: {
        requestId: owner.intent.requestId,
        originId: owner.intent.originId,
        instanceId: owner.instanceId,
      },
    },
  });
  expect(Object.isFrozen(body)).toBe(true);
  expect(Object.isFrozen(body.app_metadata)).toBe(true);
  expect(Object.isFrozen(body.app_metadata.essential_budget_setup_owner)).toBe(
    true,
  );
  for (const [record, input] of [
    [firstOwnerRecord(), "synthetic"],
    [{ ...owner, provisionedAt: "2026-11-17T12:00:02.000Z" }, "synthetic"],
    [owner, undefined],
    [owner, ""],
  ])
    expect(() => creation(record, input)).toThrow("invalid_input");
});
it("matches confirmed Auth identity with exact private marker and tolerates unrelated provider metadata", () => {
  const current = user();
  expect(matches(saved(), current)).toBe(true);
  expect(
    matches(saved(), {
      ...current,
      email: "OWNER@example.invalid",
      app_metadata: { ...current.app_metadata, provider: "email" },
      created_at: "2026-11-17T12:00:02Z",
    }),
  ).toBe(true);
  expect(
    matches({ ...saved(), provisionedAt: "2026-11-17T12:00:02.000Z" }, current),
  ).toBe(true);
});
it("refuses malformed, undispatched, foreign or user-editable identity correlation", () => {
  const current = user(),
    marker = current.app_metadata.essential_budget_setup_owner;
  expect(matches(null, current)).toBe(false);
  expect(matches(firstOwnerRecord(), current)).toBe(false);
  for (const candidate of [
    null,
    {},
    { ...current, id: "00000000-0000-4000-8000-000000000099" },
    { ...current, email: "different@example.invalid" },
    { ...current, role: "service_role" },
    { ...current, email_confirmed_at: null },
    { ...current, email_confirmed_at: "invalid" },
    { ...current, app_metadata: {}, user_metadata: current.app_metadata },
  ])
    expect(matches(saved(), candidate)).toBe(false);
  for (const key of ["requestId", "originId", "instanceId"] as const)
    expect(
      matches(saved(), {
        ...current,
        app_metadata: {
          essential_budget_setup_owner: {
            ...marker,
            [key]: "00000000-0000-4000-8000-000000000099",
          },
        },
      }),
    ).toBe(false);
  expect(
    matches(saved(), {
      ...current,
      app_metadata: {
        essential_budget_setup_owner: { ...marker, extra: true },
      },
    }),
  ).toBe(false);
});
it("maps provider failures into stable recovery and input states without provider diagnostics", () => {
  for (const [status, body, code] of [
    [401, {}, "capability_unavailable"],
    [403, {}, "capability_unavailable"],
    [429, {}, "retry_later"],
    [400, { code: "weak_password" }, "invalid_input"],
    [422, { code: "email_exists" }, "recovery_required"],
    [500, { private: "diagnostic" }, "recovery_required"],
    [400, { message: "email exists" }, "recovery_required"],
  ] as const) {
    const error = failure(status, body);
    expect(error.message).toBe(code);
    expect(error.cause).toBeUndefined();
  }
});
it("returns only the completed original and explicit password outcome", () => {
  const complete = { ...saved(), provisionedAt: "2026-11-17T12:00:02.000Z" };
  for (const outcome of ["accepted", "unchanged", "uncertain"]) {
    const value = result(complete, outcome);
    expect(value).toEqual({ owner: complete, passwordOutcome: outcome });
    expect(Object.isFrozen(value)).toBe(true);
  }
  expect(() => result(saved(), "accepted")).toThrow("recovery_required");
  expect(() => result(complete, "password value")).toThrow(/^invalid_input$/);
});
