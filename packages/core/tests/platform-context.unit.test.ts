import { hostedPreferenceScope } from "../src/platform-context.js";
import { describe, expect, it } from "vitest";
import { dataOperationSchema, isDataMutation } from "../src/data-operations.js";
import {
  connectionContextSchema,
  connectionSelectionSchema,
  sessionContextSchema,
  sameConnection,
  sameSession,
  nextConnectionGeneration,
} from "../src/platform-context.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const connection = { connectionId: id, generation: 1, mode: "hosted" } as const;
const session = { ...connection, instanceId: id, userId: id };

describe("selected connection and established session contexts", () => {
  it("allowlists existing portable operations without accepting RPC or SQL names", () => {
    for (const name of [
      "bootstrap",
      "budget.list",
      "home-dashboard.read",
      "budget.mutate",
      "account.mutate",
      "category.mutate",
      "flow.mutate",
      "transaction.mutate",
      "occurrence.mutate",
      "occurrence-save.mutate",
      "resolution.mutate",
    ])
      expect(dataOperationSchema.parse(name)).toBe(name);
    for (const value of [
      null,
      "sql",
      "fn_budget_mutate",
      "budget.mutate; SELECT 1",
      "backup.restore",
      {},
    ])
      expect(dataOperationSchema.safeParse(value).success).toBe(false);
  });
  it("advances safe generations without wrapping or accepting invalid counters", () => {
    expect(nextConnectionGeneration(0)).toBe(1);
    expect(nextConnectionGeneration(Number.MAX_SAFE_INTEGER - 1)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(() => nextConnectionGeneration(Number.MAX_SAFE_INTEGER)).toThrow(
      "capability_unavailable",
    );
    for (const value of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(() => nextConnectionGeneration(value)).toThrow("invalid_input");
  });
  it("accepts explicit modes and safe generations without credentials or claimed permissions", () => {
    expect(
      connectionSelectionSchema.parse({ connectionId: id, mode: "local" }),
    ).toEqual({ connectionId: id, mode: "local" });
    expect(connectionSelectionSchema.safeParse(connection).success).toBe(false);
    expect(
      connectionSelectionSchema.safeParse({
        connectionId: "invalid",
        mode: "local",
      }).success,
    ).toBe(false);
    expect(connectionContextSchema.parse(connection)).toEqual(connection);
    expect(sessionContextSchema.parse(session)).toEqual(session);
    expect(
      connectionContextSchema.parse({ ...connection, mode: "local" }).mode,
    ).toBe("local");
    for (const patch of [
      { generation: 0 },
      { generation: 1.5 },
      { generation: Number.MAX_SAFE_INTEGER + 1 },
      { connectionId: "invalid" },
      { mode: "desktop" },
      { token: "private" },
      { role: "owner" },
    ])
      expect(
        connectionContextSchema.safeParse({ ...connection, ...patch }).success,
      ).toBe(false);
    for (const patch of [
      { userId: null },
      { instanceId: null },
      { userId: "invalid" },
      { permission: "owner" },
    ])
      expect(
        sessionContextSchema.safeParse({ ...session, ...patch }).success,
      ).toBe(false);
    expect(sessionContextSchema.safeParse(connection).success).toBe(false);
  });

  it("separates reused identifiers by connection, generation, mode, instance and user", () => {
    expect(sameConnection(connection, { ...connection })).toBe(true);
    expect(sameSession(session, { ...session })).toBe(true);
    for (const changed of [
      { ...session, connectionId: other },
      { ...session, generation: 2 },
      { ...session, mode: "local" as const },
      { ...session, instanceId: other },
      { ...session, userId: other },
    ])
      expect(sameSession(session, changed)).toBe(false);
  });
});

it("isolates preferences for cloned instance and user IDs in different projects", () => {
  const context = {
    connectionId: "00000000-0000-4000-8000-000000000001",
    generation: 1,
    mode: "hosted" as const,
    instanceId: "00000000-0000-4000-8000-000000000002",
    userId: "00000000-0000-4000-8000-000000000003",
  };
  const first = hostedPreferenceScope("a".repeat(20), context);
  expect(first).toEqual({
    instance: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co:" + context.instanceId,
    user: context.userId,
  });
  expect(hostedPreferenceScope("b".repeat(20), context)).not.toEqual(first);
  expect(() =>
    hostedPreferenceScope("a".repeat(20), { ...context, mode: "local" }),
  ).toThrow("capability_unavailable");
});

it("separates read outcomes from uncertain mutation outcomes", () => {
  expect(isDataMutation("bootstrap")).toBe(false);
  expect(isDataMutation("budget.list")).toBe(false);
  expect(isDataMutation("home-dashboard.read")).toBe(false);
  expect(dataOperationSchema.parse("notifications.read")).toBe(
    "notifications.read",
  );
  expect(isDataMutation("notifications.read")).toBe(false);
  expect(isDataMutation("budget.mutate")).toBe(true);
});

it("classifies job reads separately from cancellable/replayable mutations", () => {
  expect(dataOperationSchema.parse("job.read")).toBe("job.read");
  expect(isDataMutation("job.read")).toBe(false);
  expect(isDataMutation("job.mutate")).toBe(true);
  expect(isDataMutation("search.mutate")).toBe(true);
});

it("classifies instance invitation commands as explicit mutations", () => {
  expect(dataOperationSchema.parse("instance-invitation.mutate")).toBe(
    "instance-invitation.mutate",
  );
  expect(isDataMutation("instance-invitation.mutate")).toBe(true);
  expect(
    dataOperationSchema.safeParse("fn_instance_invitation_mutate").success,
  ).toBe(false);
});

it("separates member reset issuance from original-only receipt reads", () => {
  for (const operation of [
    "instance-member-reset-issue.mutate",
    "instance-member-reset-issue.read",
  ] as const)
    expect(dataOperationSchema.parse(operation)).toBe(operation);
  expect(isDataMutation("instance-member-reset-issue.mutate")).toBe(true);
  expect(isDataMutation("instance-member-reset-issue.read")).toBe(false);
  expect(
    dataOperationSchema.safeParse("instance-member-reset.redeem").success,
  ).toBe(false);
});
