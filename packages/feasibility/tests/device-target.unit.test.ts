import { describe, expect, it } from "vitest";
import {
  assertDisposableDeviceTarget,
  identifyCreatedDeviceTarget,
} from "../src/device-target.js";

const request = {
  project: "fixture-project",
  projectNumber: "123456789",
  token: "a5a0b1d6-71c6-4b34-8536-5f02eb9aad23",
  model: "shiba",
  api: "36",
  expireTime: "2026-10-15T23:00:00Z",
};
const target = {
  ...request,
  name: "projects/123456789/deviceSessions/server-assigned",
};
const session = {
  name: target.name,
  expireTime: request.expireTime,
  state: "ACTIVE",
  clientInfo: {
    client: "essential-budget-recovery-fixture",
    version: request.token,
  },
  androidDevice: { androidModelId: "shiba", androidVersionId: "36" },
  createTime: "2026-10-15T22:50:00Z",
};

describe("disposable device identity", () => {
  it("accepts the server-assigned numeric project name without mutating the observation", () => {
    const input = structuredClone(session);
    expect(assertDisposableDeviceTarget(input, target)).toEqual({
      name: target.name,
      state: "ACTIVE",
    });
    expect(input).toEqual(session);
  });
  it("accepts the authorized project ID form and a changed creation timestamp", () => {
    const name = "projects/fixture-project/deviceSessions/another-server-id";
    expect(
      assertDisposableDeviceTarget(
        { ...session, name, createTime: "2026-10-15T22:50:00.570422Z" },
        { ...target, name },
      ),
    ).toEqual({ name, state: "ACTIVE" });
  });
  for (const state of [
    "REQUESTED",
    "PENDING",
    "FINISHED",
    "EXPIRED",
    "UNAVAILABLE",
    "ERROR",
  ]) {
    it(`preserves the recognized ${state} lifecycle state`, () => {
      expect(
        assertDisposableDeviceTarget({ ...session, state }, target).state,
      ).toBe(state);
    });
  }
  it.each([
    { ...session, name: target.name + "-foreign" },
    {
      ...session,
      androidDevice: { ...session.androidDevice, androidModelId: "other" },
    },
    {
      ...session,
      androidDevice: { ...session.androidDevice, androidVersionId: "34" },
    },
    { ...session, expireTime: "invalid" },
    { ...session, state: "UNKNOWN" },
    {},
    null,
  ])("rejects substituted or malformed observations", (observation) => {
    expect(() => assertDisposableDeviceTarget(observation, target)).toThrow();
  });
  it("rejects a self-consistent resource in a foreign project", () => {
    const name = "projects/foreign-project/deviceSessions/server-assigned";
    expect(() =>
      assertDisposableDeviceTarget({ ...session, name }, { ...target, name }),
    ).toThrow(/identity mismatch/);
  });
  it("validates the expected identity rather than trusting its caller", () => {
    expect(() =>
      assertDisposableDeviceTarget(session, { ...target, token: "not-a-uuid" }),
    ).toThrow();
    expect(() =>
      identifyCreatedDeviceTarget({}, { ...request, expireTime: "never" }),
    ).toThrow();
  });
});

describe("authenticated creation receipt", () => {
  it("accepts the exact create response and preserves its immutable identity", () => {
    expect(identifyCreatedDeviceTarget(session, request)).toEqual({
      name: target.name,
      state: "ACTIVE",
    });
  });
  it("refuses a create response for a different request", () => {
    expect(() =>
      identifyCreatedDeviceTarget(
        { ...session, clientInfo: { ...session.clientInfo, version: "other" } },
        request,
      ),
    ).toThrow();
    expect(() =>
      identifyCreatedDeviceTarget(
        { ...session, expireTime: "2026-10-15T23:01:00Z" },
        request,
      ),
    ).toThrow();
    expect(() =>
      identifyCreatedDeviceTarget(
        { ...session, clientInfo: undefined },
        request,
      ),
    ).toThrow();
  });
  it("accepts later provider changes to timestamps and client metadata without changing identity", () => {
    expect(
      assertDisposableDeviceTarget(
        {
          ...session,
          expireTime: "2026-10-15T23:00:30.206192Z",
          clientInfo: undefined,
        },
        target,
      ),
    ).toEqual({ name: target.name, state: "ACTIVE" });
  });
  it("never chooses a cleanup identity from a session listing", () => {
    expect(() =>
      identifyCreatedDeviceTarget({ deviceSessions: [session] }, request),
    ).toThrow();
    expect(() => identifyCreatedDeviceTarget({}, request)).toThrow();
  });
});
